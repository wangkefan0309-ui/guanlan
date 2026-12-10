const localDay = new Intl.DateTimeFormat('sv-SE');

export function localDate(now = new Date(), timeZone?: string): string {
  return (timeZone === undefined ? localDay : new Intl.DateTimeFormat('sv-SE', { timeZone })).format(now);
}
