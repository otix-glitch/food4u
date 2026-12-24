// Formats a price in the shop's currency: ₦4,500 for naira, $14.50 for dollars.
// Whole amounts drop the decimals; anything with kobo or cents keeps two.
export function formatMoney(amount, currency = 'NGN') {
	const value = Number(amount) || 0;
	const whole = Math.round(value * 100) % 100 === 0;
	try {
		return new Intl.NumberFormat(currency === 'NGN' ? 'en-NG' : undefined, {
			style: 'currency',
			currency,
			minimumFractionDigits: whole ? 0 : 2,
			maximumFractionDigits: 2
		}).format(value);
	} catch {
		return `${currency} ${value.toFixed(2)}`;
	}
}
