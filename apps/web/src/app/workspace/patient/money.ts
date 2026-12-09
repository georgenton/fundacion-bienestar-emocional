// The command contract accepts at most 100,000,000 minor units.
const maximumMinor = 100_000_000;

export function dollarCents(value: string): number | null {
  const parts = /^(\d{1,7})(?:[,.](\d{1,2}))?$/.exec(value.trim());
  if (!parts) return null;
  const whole = parts[1]!;
  const fractional = parts[2] ?? "";
  const cents = Number(whole) * 100 + Number(fractional.padEnd(2, "0"));
  return cents > 0 && cents <= maximumMinor ? cents : null;
}
