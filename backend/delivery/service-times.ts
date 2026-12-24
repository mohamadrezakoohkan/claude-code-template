import type { Pool, PoolClient } from 'pg';
import { BuyerError } from '../buyer-error.ts';
import { findProduct, lockProducts, type Product } from '../catalog/products.ts';
import { type Clock, labelOfDay, labelOfPeriod, offsetAt, shopTimeInWords, shopTimeZone, toShopTime } from './shop-time.ts';

// Every service can be booked Monday to Friday, at these hours of the shop's clock.
const startHours = [10, 11, 12, 13, 14, 15];
const minutesPerService = 60;
/** How many days a buyer can choose from. Today is the first one. */
const daysToChooseFrom = 14;

/** "Monday to Friday between 10:00 and 16:00, Madrid time": from the first start to the end of the last service. */
export const openingHoursInWords =
  `Monday to Friday between ${startHours[0]}:00 and ${startHours.at(-1)! + minutesPerService / 60}:00, ${shopTimeInWords}`;

export type ServiceTime = { start: string; time_zone: string; label: string };

type OrderedService = { product_id: string; product_name: string; service_start: Date | null };

export function describeTime(start: Date): ServiceTime {
  return { start: toShopTime(start), time_zone: shopTimeZone, label: labelOf(start) };
}

function labelOf(start: Date): string {
  return labelOfPeriod(start, endOfTime(start));
}

export function endOfTime(start: Date): Date {
  return new Date(start.getTime() + minutesPerService * 60_000);
}

/** Lists the times of a service that a buyer can still choose, the last day it looked at, and the place. */
export async function findFreeTimes(db: Pool, productId: string, now: Clock) {
  const product = await findProduct(db, productId);
  refuseOtherProducts(product);
  const booked = await db.query<{ service_start: Date }>(
    'SELECT service_start FROM booked_times WHERE product_id = $1',
    [productId],
  );
  const bookedStarts = new Set(booked.rows.map((row) => row.service_start.getTime()));
  const moment = now(); // once, so that the times and the last day always belong together
  return {
    product_name: product.name,
    place: await findPlace(db, productId),
    times: startsToChooseFrom(moment)
      .filter((start) => !bookedStarts.has(start.getTime()))
      .map(describeTime),
    last_day_shown: labelOfDay(daysToShow(moment).at(-1)!),
  };
}

/** Where the buyer of this service goes. */
export async function findPlace(db: Pool, serviceId: string): Promise<string> {
  const services = await db.query<{ place: string }>('SELECT place FROM services WHERE product_id = $1', [serviceId]);
  return services.rows[0]!.place;
}

/** Every day a buyer can choose from, weekends included, as noon in UTC on that day. */
function daysToShow(now: Date): Date[] {
  const today = toShopTime(now).slice(0, 10);
  return Array.from({ length: daysToChooseFrom }, (_, daysFromToday) => {
    // Count the days in UTC, where every day has 24 hours.
    const noon = new Date(`${today}T12:00:00Z`);
    noon.setUTCDate(noon.getUTCDate() + daysFromToday);
    return noon;
  });
}

/** Every start that follows from the opening hours and has not passed, whether it is taken or not. */
function startsToChooseFrom(now: Date): Date[] {
  const starts: Date[] = [];
  for (const noon of daysToShow(now)) {
    const isWeekend = noon.getUTCDay() === 0 || noon.getUTCDay() === 6;
    if (isWeekend) continue;

    // Clocks change at night, so the offset at noon is right for all opening hours of that day.
    const date = noon.toISOString().slice(0, 10);
    for (const hour of startHours) starts.push(new Date(`${date}T${hour}:00:00${offsetAt(noon)}`));
  }
  return starts.filter((start) => start > now);
}

/** Refuses a time that a buyer cannot put in a cart now, and says why. */
export async function refuseWrongTime(db: PoolClient, product: Product, start: Date, now: Clock): Promise<void> {
  refuseOtherProducts(product);
  let problem = await problemWithTime(db, product.product_id, start, now);
  if (!problem && !startsToChooseFrom(now()).some((possible) => possible.getTime() === start.getTime())) {
    problem =
      `is not a time to choose. Services start on the hour from ${startHours[0]}:00 to ${startHours.at(-1)}:00, ` +
      `Monday to Friday, in the ${daysToChooseFrom} days that start today`;
  }
  if (problem) {
    throw new BuyerError(
      `"${product.name}" on ${labelOf(start)} ${problem}. The cart was not changed.`,
      'Call find_times to see the free times, then set_time with one of them.',
    );
  }
}

/** Refuses when a chosen time has started or is taken, and names every such service and time. */
export async function refuseUnavailableTimes(
  db: Pool | PoolClient,
  ordered: OrderedService[],
  now: Clock,
): Promise<void> {
  const problems: string[] = [];
  for (const { product_id, product_name, service_start } of ordered) {
    if (service_start === null) continue;
    const problem = await problemWithTime(db, product_id, service_start, now);
    if (problem) problems.push(`"${product_name}" on ${labelOf(service_start)} ${problem}`);
  }
  if (problems.length > 0) {
    throw new BuyerError(
      `Not available any more: ${problems.join('; ')}. Nothing was charged or taken.`,
      'Call find_times to see the free times and set_time to choose another one, or set_quantity with quantity 0 ' +
        'to remove the service. Then checkout and pay_order.',
    );
  }
}

/** Books every chosen time for a paid order, or refuses. Undo the whole transaction when it refuses. */
export async function bookTimes(
  transaction: PoolClient,
  orderId: string,
  ordered: OrderedService[],
  now: Clock,
): Promise<void> {
  const services = ordered.filter((item) => item.service_start !== null);
  // Payments for the same service wait here for each other, so the check below stays true until the end.
  await lockProducts(transaction, services.map((service) => service.product_id));
  await refuseUnavailableTimes(transaction, services, now);
  for (const { product_id, service_start } of services) {
    await transaction.query('INSERT INTO booked_times (product_id, service_start, order_id) VALUES ($1, $2, $3)', [
      product_id,
      service_start,
      orderId,
    ]);
  }
}

async function problemWithTime(
  db: Pool | PoolClient,
  productId: string,
  start: Date,
  now: Clock,
): Promise<string | undefined> {
  if (start <= now()) return 'has already started';
  const booked = await db.query('SELECT 1 FROM booked_times WHERE product_id = $1 AND service_start = $2', [
    productId,
    start,
  ]);
  if (booked.rows.length > 0) return 'is taken by another buyer';
  return undefined;
}

function refuseOtherProducts(product: Product): void {
  if (product.type !== 'service') {
    throw new BuyerError(
      `"${product.name}" is not a service, so it has no times.`,
      'Call set_quantity to put it in the cart.',
    );
  }
}
