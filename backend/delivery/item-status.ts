import type { ProductType } from '../catalog/products.ts';
import type { Parcel } from './parcels.ts';

export type PaidItemStatus = 'ready_to_download' | Parcel['status'] | 'booked';

/**
 * Says how far the delivery of one product in a paid order is. Each product type has its own case, so a
 * new type does not compile until it has one. A paid order with a physical product always has a parcel.
 */
export function statusOfPaidItem(type: ProductType, parcel: Parcel | undefined): PaidItemStatus {
  switch (type) {
    case 'digital':
      return 'ready_to_download';
    case 'physical':
      return parcel!.status;
    case 'service':
      return 'booked';
  }
}
