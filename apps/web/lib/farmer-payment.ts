// B.I. paying an individual farmer, confirmed eligible gross payment in euros.
// Parse decimal text directly and round once per payment, in cents.
export function farmerPayment(gross: string) {
  const match = /^(\d{1,12})(?:[.,](\d{1,2}))?$/.exec(gross.trim());
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (!cents) return null;
  const tax = Math.floor((cents * 3 + 50) / 100);
  return { tax, net: cents - tax };
}
