import type { Item } from '../cart/cart.ts';
import type { Parcel } from './parcels.ts';
import { endOfTime } from './service-times.ts';

export type PaidItemStatus = 'ready_to_download' | Parcel['status'] | 'booked' | 'finished';

/**
 * Says how far the delivery of one product in a paid order is. Each product type has its own case, so a
 * new type does not compile until it has one. A paid order with a physical product always has a parcel,
 * and a paid service always has a time.
 */
export function statusOfPaidItem(item: Item, parcel: Parcel | undefined, now: Date): PaidItemStatus {
  switch (item.type) {
    case 'digital':
      return 'ready_to_download';
    case 'physical':
      return parcel!.status;
    case 'service':
      return endOfTime(item.service_start!) <= now ? 'finished' : 'booked';
  }
}
