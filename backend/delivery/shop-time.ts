/** The one time zone of the shop. Opening hours are in this zone, and so is every time a buyer sees. */
export const shopTimeZone = 'Europe/Madrid';

/** The same zone in words: "Madrid time". */
export const shopTimeInWords = `${shopTimeZone.split('/').at(-1)!.replaceAll('_', ' ')} time`;

/** Tells what time it is now. Tests pass their own to the connector. */
export type Clock = () => Date;

const numberFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: shopTimeZone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
  hourCycle: 'h23',
  timeZoneName: 'longOffset',
});
const wordFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: shopTimeZone,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZoneName: 'shortOffset',
});

/** Splits a moment into named parts, such as { hour: '15', minute: '00' }. */
function partsOf(format: Intl.DateTimeFormat, moment: Date): Record<string, string> {
  return Object.fromEntries(format.formatToParts(moment).map((part) => [part.type, part.value]));
}

/** How far the shop's clocks are ahead of UTC at this moment, such as "+01:00". */
export function offsetAt(moment: Date): string {
  const offset = partsOf(numberFormat, moment).timeZoneName!.replace('GMT', ''); // from "GMT+01:00"
  return offset || '+00:00';
}

/** Writes a moment on the shop's clock, with its offset: "2027-01-04T15:00:00+01:00". */
export function toShopTime(moment: Date): string {
  const { year, month, day, hour, minute, second, fractionalSecond } = partsOf(numberFormat, moment);
  const fraction = fractionalSecond === '000' ? '' : `.${fractionalSecond}`;
  return `${year}-${month}-${day}T${hour}:${minute}:${second}${fraction}${offsetAt(moment)}`;
}

/** Describes one moment: "Monday 4 January 2027, 15:00:20, Madrid time (UTC+1)". */
export function labelOfMoment(moment: Date): string {
  const { hour, minute, second } = partsOf(numberFormat, moment);
  return `${labelOfDay(moment)}, ${hour}:${minute}:${second}, ${zoneOf(moment)}`;
}

/** Describes a period within one day: "Monday 4 January 2027, 15:00-16:00, Madrid time (UTC+1)". */
export function labelOfPeriod(start: Date, end: Date): string {
  const from = partsOf(numberFormat, start);
  const to = partsOf(numberFormat, end);
  return `${labelOfDay(start)}, ${from.hour}:${from.minute}-${to.hour}:${to.minute}, ${zoneOf(start)}`;
}

/** Describes a day: "Monday 4 January 2027". */
export function labelOfDay(moment: Date): string {
  const { weekday, day, month, year } = partsOf(wordFormat, moment);
  return `${weekday} ${day} ${month} ${year}`;
}

function zoneOf(moment: Date): string {
  const offset = partsOf(wordFormat, moment).timeZoneName!.replace('GMT', 'UTC'); // from "GMT+1"
  return `${shopTimeInWords} (${offset})`;
}
