'use client';

// Готовое описание под полями карточки: собирается из того, что сейчас введено в форме.
import { useEffect, useRef, useState } from 'react';
import { cleanEquipment, saleText } from '@/lib/sale-text';

export function SaleTextPreview({ company }: { company: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  useEffect(() => {
    const form = ref.current?.closest('form');
    if (!form) return;
    const build = () => {
      const fd = new FormData(form);
      const s = (k: string) => String(fd.get(k) ?? '').trim();
      const lines = (k: string) => JSON.stringify(s(k).split('\n'));
      setText(saleText({
        title: s('title') || [s('make'), s('model'), s('complectation')].filter(Boolean).join(' '),
        adTitle: s('adTitle'), plate: s('plate'), color: s('color'), colorInterior: s('colorInterior'), highlights: lines('highlights'),
        equipment: JSON.stringify(cleanEquipment(s('equipment').split('\n'))),
      }, company));
    };
    // Поля каталога Авито обновляют значения чуть позже события
    const later = () => { setTimeout(build, 50); };
    const first = setTimeout(build, 300);
    form.addEventListener('input', later);
    form.addEventListener('change', later);
    return () => { clearTimeout(first); form.removeEventListener('input', later); form.removeEventListener('change', later); };
  }, [company]);
  return (
    <div ref={ref} className="field">
      Готовое описание
      <div className="notice small" style={{ whiteSpace: 'pre-line', maxHeight: 420, overflowY: 'auto', overflowWrap: 'anywhere' }}>{text}</div>
    </div>
  );
}
