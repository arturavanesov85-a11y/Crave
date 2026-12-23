import { describe, expect, it } from 'vitest';
import { avitoDescription } from '@/lib/avito';
import { DEFAULT_COMPANY, SALE_DIVIDER, cleanEquipment, cleanHighlights, equipmentGroups, saleText } from '@/lib/sale-text';

const car = { title: 'Porsche 911 Carrera 4S Carrera 4S', color: 'Оранжевый', colorInterior: 'чёрный', highlights: JSON.stringify(['- Карбоновый обвес', 'Люк']), equipment: JSON.stringify(['Салон и комфорт:', '• Память сидений', '', '', '- Bluetooth,']), price: 100, priceVat: true };

describe('описание машины в продаже', () => {
  it('порядок: бренд, машина, компания, черта, комплектация', () => {
    expect(saleText(car, 'О компании')).toBe(['CRAVE. DRIVE YOUR EMOTIONS', '', 'Porsche 911 Carrera 4S', 'Цвет кузова: оранжевый', 'Цвет салона: чёрный', 'Карбоновый обвес', 'Люк', '', 'О компании', '', SALE_DIVIDER, '', 'САЛОН И КОМФОРТ', 'Память сидений', 'Bluetooth'].join('\n'));
  });
  it('пустые поля не оставляют пустых строк, черты без комплектации нет', () => {
    expect(saleText({ ...car, color: null, colorInterior: ' ', highlights: null, equipment: null }, 'О компании')).toBe('CRAVE. DRIVE YOUR EMOTIONS\n\nPorsche 911 Carrera 4S\n\nО компании');
  });
  it('вставленное целиком старое или готовое описание очищается от вступления и блока о компании', () => {
    expect(cleanEquipment(['Легендарный спорткар', 'CRAVE DRIVE YOUR EMOTIONS', '✓ Лизинг и автокредитование', '━━━━━━━━━━', 'ИНФОРМАЦИЯ ОБ АВТОМОБИЛЕ', '', 'ДИНАМИКА И УПРАВЛЕНИЕ', '• Люк'])).toEqual(['ДИНАМИКА И УПРАВЛЕНИЕ:', 'Люк']);
    expect(cleanEquipment(saleText(car, DEFAULT_COMPANY).split('\n'))).toEqual(['САЛОН И КОМФОРТ:', 'Память сидений', 'Bluetooth']);
    expect(cleanEquipment(['CRAVE | DRIVE YOUR EMOTIONS', '━━━━━━━━━━', 'ИНФОРМАЦИЯ ОБ АВТОМОБИЛЕ'])).toEqual([]);
  });
  it('повторная очистка ничего не меняет, повторы опций убираются, числа с минусом целы', () => {
    const once = cleanEquipment(['Мультимедиа:', '- USB', 'BOSE', '-20 °C']);
    expect(once).toEqual(['Мультимедиа:', 'USB', 'BOSE', '-20 °C']);
    expect(cleanEquipment(once)).toEqual(once);
    expect(cleanHighlights(['Люк', '- Люк', ''])).toEqual(['Люк']);
    expect(equipmentGroups(once)).toEqual([{ title: 'Мультимедиа', items: ['USB', 'BOSE', '-20 °C'] }]);
  });
  it('Авито: разметка, НДС и предел длины', () => {
    const html = avitoDescription(car, 'A & B');
    expect(html.startsWith('<p>CRAVE. DRIVE YOUR EMOTIONS</p><br><p>Porsche 911 Carrera 4S</p>')).toBe(true);
    expect(html).toContain('<p>Цена указана с НДС</p>');
    expect(html).toContain('<p>A &amp; B</p>');
    expect(html).toContain('<p><strong>САЛОН И КОМФОРТ</strong></p>');
    expect(avitoDescription({ ...car, equipment: JSON.stringify(Array(300).fill('Очень длинная строка комплектации')) }, 'x').length).toBeLessThanOrEqual(7400);
  });
});
