const maskedNumber = /^\d{0,3}\*{4}\d{0,4}$/;
const formattedNumber = /^\+?[\d\s().-]+$/;
const whatsappAddress = /^\+?(\d+)(?::\d+)?@(c\.us|s\.whatsapp\.net|lid)$/i;

export function isMaskedPhone(value) {
  return typeof value === 'string' && maskedNumber.test(value.trim());
}

/** Presentation only. Never use the returned value for storage or delivery. */
export function maskPhone(value) {
  const source = String(value ?? '').trim();
  if (!source || isMaskedPhone(source)) return source;
  // Explicit demonstration IDs contain no real customer's telephone number.
  if (/^demo-\d+$/i.test(source)) return source;
  const digits = source.replace(/\D/g, '');
  if (digits.length >= 10) return `${digits.slice(0, 3)}****${digits.slice(-4)}`;
  if (digits.length >= 8) return `${digits.slice(0, 2)}****${digits.slice(-2)}`;
  if (digits.length >= 5) return `${digits.slice(0, 1)}****${digits.slice(-1)}`;
  return '****';
}

/** Hide numeric identity fallbacks without rewriting ordinary names or text. */
export function maskFallbackName(value, rawPhone) {
  if (typeof value !== 'string') return value;
  const candidate = value.trim();
  if (isMaskedPhone(candidate)) return candidate;
  const address = candidate.match(whatsappAddress);
  if (address) return maskPhone(address[1]);
  const digits = candidate.replace(/\D/g, '');
  const matchesPhone = digits && digits === String(rawPhone ?? '').replace(/\D/g, '');
  if (formattedNumber.test(candidate) && (digits.length >= 5 || matchesPhone) && digits.length <= 20) return maskPhone(candidate);
  return value;
}

const withoutExternalIdentifiers = value => {
  const { externalId, external_id, chatId, chat_id, ...safe } = value;
  return safe;
};

export function publicContact(value) {
  if (!value) return value;
  return { ...withoutExternalIdentifiers(value), name: maskFallbackName(value.name, value.phone), phone: maskPhone(value.phone) };
}

export function publicConversation(value) {
  if (!value) return value;
  return { ...withoutExternalIdentifiers(value), name: maskFallbackName(value.name, value.phone), phone: maskPhone(value.phone) };
}

export function publicMessage(value) {
  if (!value) return value;
  return { ...withoutExternalIdentifiers(value), authorName: maskFallbackName(value.authorName) };
}
