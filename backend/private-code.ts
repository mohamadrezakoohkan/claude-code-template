import { randomBytes } from 'node:crypto';

/** Makes a code nobody can guess (128 random bits). It is the only key to a guest's cart or order. */
export function newPrivateCode(kind: 'cart' | 'order'): string {
  return `${kind}_${randomBytes(16).toString('hex')}`;
}
