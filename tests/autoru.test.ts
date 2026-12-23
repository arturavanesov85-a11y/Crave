import { describe, expect, it } from 'vitest';
import { autoruCarXml, autoruProblems, type AutoruMod } from '@/lib/autoru';

const car = {
  id: 'c1', title: 'Porsche 911 Carrera 4S Carrera 4S', colorInterior: 'чёрный', highlights: JSON.stringify(['Люк']), make: 'Porsche', model: '911 Carrera 4S', year: 2021, mileageKm: 29025, vin: 'WP0ZZZ99ZMS200000', price: 1690000000, priceVat: true,
  color: 'Оранжевый', description: null, equipment: JSON.stringify(['Кузов:', 'Спортивный выхлоп']), photos: JSON.stringify(['/cars/x/00.webp']),
  avito: JSON.stringify({ owners: '1', wheel: 'Левый' }), supply: 'stock', status: 'published',
};
const mod: AutoruMod = { mark: 'Porsche', folder: '911, VIII (992)', modification: 'Carrera 4S 3.0 AMT (450 л.с.) 4WD', techParamId: '1', body: 'Купе', years: '2018–2024', complectations: [], score: 10 };

describe('Авто.ру', () => {
  it('собирает объявление из карточки', () => {
    const xml = autoruCarXml(car, mod, (p) => `https://x${p}.jpg`, 'О компании');
    expect(xml).toContain('<folder_id>911, VIII (992)</folder_id>');
    expect(xml).toContain('<owners_number>Один владелец</owners_number>');
    expect(xml).toContain('<price>16900000</price>');
    expect(xml).toContain('<description>CRAVE. DRIVE YOUR EMOTIONS\n\nPorsche 911 Carrera 4S\nЦвет кузова: оранжевый\nЦвет салона: чёрный\n\nЛюк\n\nО компании');
    expect(xml).toContain('<with_nds>true</with_nds>');
    expect(xml).toContain('<color>Оранжевый</color>');
    expect(xml).toContain('<image>https://x/cars/x/00.webp.jpg</image>');
  });
  it('не отправляет машину без модификации и VIN', () => {
    const p = autoruProblems({ ...car, vin: null }, { mod: null, candidates: [], auto: false, reason: 'подходят несколько модификаций — выберите одну' });
    expect(p).toContain('подходят несколько модификаций — выберите одну');
    expect(p).toContain('нет VIN (17 знаков)');
  });
});
