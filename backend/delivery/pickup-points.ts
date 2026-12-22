import type { ProductType } from '../catalog/products.ts';

/** Every place where a buyer can collect a parcel. They are made up. */
export const pickupPoints = [
  { pickup_point_id: 'north-station', name: 'North Station', address: '12 Lantern Street, next to the station entrance' },
  { pickup_point_id: 'old-market', name: 'Old Market', address: 'Stall 5, Old Market Hall' },
  { pickup_point_id: 'harbour-kiosk', name: 'Harbour Kiosk', address: '3 Quay Road, by the ferry stop' },
];

export function needsPickupPoint(items: { type: ProductType }[]): boolean {
  return items.some((item) => item.type === 'physical');
}
