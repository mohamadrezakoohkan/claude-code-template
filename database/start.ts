// Starts the database container and waits until it accepts connections. Safe to run at any time.

import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { connectToDatabase, localDatabase } from './connection.ts';

const containerName = 'online-shop-database';
const volumeName = 'online-shop-database';
const secondsToWait = 30;

function docker(...args: string[]) {
  return spawnSync('docker', args, { encoding: 'utf8' });
}

function stopWithMessage(message: string): never {
  console.error(message);
  process.exit(1);
}

/** Starts the container if there is one. Says whether the database now has its port. */
function startExisting(container: string): boolean {
  docker('start', container);
  return hasItsPort(container);
}

/** Only a running container has a port. One that started while its port was taken runs without it. */
function hasItsPort(container: string): boolean {
  return docker('port', container, '5432').status === 0;
}

async function isPortInUse(): Promise<boolean> {
  const connection = connect(localDatabase.port, localDatabase.host);
  try {
    await once(connection, 'connect');
    return true;
  } catch {
    return false;
  } finally {
    connection.destroy();
  }
}

async function startContainer(): Promise<void> {
  const dockerCheck = docker('version');
  if (dockerCheck.error) {
    stopWithMessage('The "docker" command was not found: install Colima and docker-cli, run "colima start", then try again.');
  }
  if (dockerCheck.status !== 0) {
    stopWithMessage('Docker is not running, so the database cannot start: run "colima start", then try again.');
  }

  // Docker does not always report a taken port, so look first. Our own container may hold the port for a
  // moment after it stops, so look for a few seconds.
  const deadline = Date.now() + 5000;
  while (!hasItsPort(containerName) && (await isPortInUse())) {
    if (Date.now() > deadline) {
      stopWithMessage(
        `Port ${localDatabase.port} is taken by another program, so the database cannot start: ` +
          'stop that program, then try again.',
      );
    }
    await sleep(200);
  }

  // Using the id makes sure that a container another run creates in the meantime is never removed.
  const existingId = docker('container', 'inspect', '--format', '{{.Id}}', containerName).stdout.trim();
  if (existingId) {
    if (startExisting(existingId)) return;
    // It cannot get its port back, but it can be replaced: the data is in the volume, not in the container.
    docker('rm', '--force', existingId);
  }

  const created = docker(
    'run',
    '--detach',
    '--name', containerName,
    '--publish', `${localDatabase.host}:${localDatabase.port}:5432`,
    '--volume', `${volumeName}:/var/lib/postgresql`,
    '--env', `POSTGRES_USER=${localDatabase.user}`,
    '--env', `POSTGRES_PASSWORD=${localDatabase.password}`,
    '--env', `POSTGRES_DB=${localDatabase.database}`,
    'postgres:18-alpine',
  );
  if (created.status === 0) return;

  // Docker prints the id of a container it created but could not start. That one is of no use.
  const unusableId = created.stdout.trim();
  if (unusableId) docker('rm', '--force', unusableId);

  // Another run may have created the container a moment ago. Then starting it works now.
  if (startExisting(containerName)) return;

  stopWithMessage(`The database container could not be started. Docker said: ${created.stderr.trim()}`);
}

async function waitUntilReady(): Promise<void> {
  const db = connectToDatabase(localDatabase.database);
  const deadline = Date.now() + secondsToWait * 1000;
  while (true) {
    try {
      await db.query('SELECT 1');
      break;
    } catch (error) {
      if (Date.now() > deadline) {
        stopWithMessage(
          `The database did not answer within ${secondsToWait} seconds. Last problem: ${error}\n` +
            `If this keeps happening, run "docker restart ${containerName}", then try again.`,
        );
      }
      await sleep(200);
    }
  }
  await db.end();
}

await startContainer();
await waitUntilReady();
