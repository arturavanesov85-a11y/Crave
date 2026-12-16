// Точка входа очереди AI-менеджера: здесь подключаются модули, регистрирующие обработчики задач (onJob).
// Каналы и ядро добавляют сюда свой импорт — тогда cron и таймер видят все типы задач.
import './engine'; // обработчики ai.reply, ai.send, ai.typing
import './lead-brief'; // lead.brief — AI-сводка по заявке
import './staff-assistant'; // staff.ask, staff.remind — AI-помощник сотрудников в боте
export { runQueue, kick, enqueue, debounce, retryJob, queueStats } from './queue';
