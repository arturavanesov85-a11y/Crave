// Распознавание и нормализация телефонов из сообщений клиентов, включая международные номера.
// Результат — только цифры: российский 7XXXXXXXXXX (как в Customer.phone) или международный E.164 без «+».

/** Нормализация одного номера. null — не похоже на телефон. */
export function normalizeAnyPhone(raw: string): string | null {
  const plus = raw.trim().startsWith('+');
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2); // 00 — международный префикс вместо «+»
  // Россия и Казахстан: 8XXXXXXXXXX, 7XXXXXXXXXX, 10 цифр с 9 (мобильный без кода).
  if (d.length === 11 && d.startsWith('8') && !plus) d = '7' + d.slice(1);
  if (d.length === 10 && d.startsWith('9') && !plus) d = '7' + d;
  if (/^7\d{10}$/.test(d)) return d;
  // Международный: с «+» или «00», 8–15 цифр, код страны не начинается с 0.
  if ((plus || raw.trim().startsWith('00')) && /^[1-9]\d{7,14}$/.test(d)) return d;
  return null;
}

/** Все телефоны в тексте (без дублей). Номера внутри длинных чисел (VIN, суммы, даты) не берутся. */
export function extractPhones(text: string): string[] {
  const found = new Set<string>();
  // Кандидат: «+» или цифра, затем цифры, пробелы, дефисы, скобки и точки; 10–20 символов.
  const re = /(?<![\d\w])(\+|00)?\d[\d\s\-().]{8,18}\d(?![\d\w])/g;
  for (const m of text.matchAll(re)) {
    const raw = m[0];
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) continue;
    // Суммы вроде «12 500 000» и даты «12.12.2026» отсекаются: телефон без «+» должен начинаться с 7, 8 или 9.
    if (!raw.startsWith('+') && !raw.startsWith('00') && !/^[789]/.test(digits)) continue;
    const n = normalizeAnyPhone(raw);
    if (n) found.add(n);
  }
  return [...found];
}

/** Номер для показа: +7 (999) 123-45-67 или +<цифры>. */
export function displayPhone(d: string) {
  return /^7\d{10}$/.test(d) ? `+7 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9)}` : `+${d}`;
}

/** Скрыть номер в тексте перед отправкой во внешнюю модель: модели номер для ответа не нужен (п. 18 ТЗ). */
export function maskPhones(text: string) {
  return text.replace(/(?<![\d\w])(\+|00)?\d[\d\s\-().]{8,18}\d(?![\d\w])/g, (m) => (extractPhones(m).length ? '[телефон]' : m));
}
