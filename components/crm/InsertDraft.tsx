'use client';

// «Вставить в ответ»: черновик AI попадает в поле ответа чата (Авито или Авто.ру). Отправляет сотрудник сам.
export function InsertDraft({ text }: { text: string }) {
  return (
    <button
      type="button"
      className="btn btn-sm"
      onClick={() => {
        const box = document.querySelector<HTMLTextAreaElement>('textarea[data-reply]');
        if (!box) { void navigator.clipboard?.writeText(text); return; }
        box.value = text;
        box.scrollIntoView({ behavior: 'smooth', block: 'center' });
        box.focus();
      }}
    >
      Вставить в ответ
    </button>
  );
}
