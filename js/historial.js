// "Ver meses anteriores": read-only Ejecución of a previous month, loaded from
// an exported JSON backup. Lives inside the Ejecución section as a sub-view
// (like the presupuestos drill-in). MEMORY ONLY: the parsed file is kept in a
// module variable, never written to any storage, and dropped on leave.
import { buildPayments, renderProjection, projectionItems } from './ejecucion.js';
import { fmt, fmt0, sum, esc, icon, tdcPill, monthLabel } from './ui.js';

// Archive palette (the live view is mint): violet structure + amber figures.
const VIO = '#a78bfa', VIO_SOFT = '#c4b5fd', AMBER = '#fbbf24';
const VIO_BG = '#1e1a2e', VIO_LINE = '#2f2950';
const THEME = { a: VIO, bg: '#2a2342', line: '#4a3f78', on: '#1a1530', bar: VIO };
const MAX_BYTES = 5 * 1024 * 1024;
const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

let open = false;
let data = null;      // { state, payments, fileName, date, dateSource }
let error = '';
let seq = 0;          // invalidates in-flight reads after a reset
// Filters + picked charges for the loaded month (also memory only).
let proj = '', projExpanded = false, sel = [];

const clearPicks = () => { proj = ''; projExpanded = false; sel = []; };
export const historialOpen = () => open;
export function openHistorial() { open = true; data = null; error = ''; clearPicks(); }
export function resetHistorial() { open = false; data = null; error = ''; seq++; clearPicks(); }

// --- Parsing (untrusted input) ---

const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const objs = v => Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : [];
const strs = v => Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);

// Lenient like handleImport; backfills optional fields like getState does.
function normalize(raw) {
    if (!isObj(raw) || !Array.isArray(raw.ingresos) || !Array.isArray(raw.gastos)
        || !Array.isArray(raw.deudas) || !isObj(raw.categories)) return null;
    const gasto = g => ({ ...g, cantidad: num(g.cantidad), tdc: typeof g.tdc === 'string' && g.tdc ? g.tdc : undefined });
    const abonos = {};
    if (isObj(raw.deudaAbonos)) Object.keys(raw.deudaAbonos).forEach(k => { abonos[k] = num(raw.deudaAbonos[k]); });
    return {
        ingresos: objs(raw.ingresos).map(i => ({ ...i, cantidad: num(i.cantidad) })),
        gastos: objs(raw.gastos).map(gasto),
        gastosRecurrentes: objs(raw.gastosRecurrentes).map(gasto),
        deudas: objs(raw.deudas),
        presupuestos: objs(raw.presupuestos).map(p => ({ ...p, items: objs(p.items) })),
        executedPayments: Array.isArray(raw.executedPayments) ? raw.executedPayments : [],
        appliedIncomes: Array.isArray(raw.appliedIncomes) ? raw.appliedIncomes : [],
        deudaAbonos: abonos,
        categories: { ingresos: strs(raw.categories.ingresos), gastos: strs(raw.categories.gastos), deudas: strs(raw.categories.deudas) },
        tdcCategories: strs(raw.tdcCategories).filter(c => strs(raw.categories.deudas).includes(c)),
        exportedAt: raw.exportedAt
    };
}

// exportedAt (new exports) → YYYY-MM-DD in the file name → file.lastModified.
function resolveDate(state, file) {
    if (typeof state.exportedAt === 'string') {
        const d = new Date(state.exportedAt);
        if (!isNaN(d)) return { date: d, dateSource: 'export' };
    }
    const m = /(\d{4})-(\d{2})-(\d{2})/.exec(file.name || '');
    if (m) {
        const d = new Date(+m[1], +m[2] - 1, +m[3]);
        if (!isNaN(d) && d.getMonth() === +m[2] - 1) return { date: d, dateSource: 'name' };
    }
    return { date: new Date(file.lastModified || Date.now()), dateSource: 'file' };
}

const shortDate = d => `${d.getDate()} ${MES[d.getMonth()]} ${d.getFullYear()}`;

function loadFile(file, rerender) {
    if (!file) return;
    if (file.size > MAX_BYTES) { error = 'El archivo es demasiado grande para ser un respaldo de la app.'; rerender(); return; }
    const my = ++seq;
    const reader = new FileReader();
    reader.onload = () => {
        if (my !== seq || !open) return;          // left the view meanwhile
        let state = null;
        try { state = normalize(JSON.parse(reader.result)); } catch (_) { state = undefined; }
        if (!state) {
            error = state === undefined
                ? 'No se pudo leer el archivo: no es un JSON válido.'
                : 'Este archivo no parece un respaldo de la app. Usa el JSON de Ajustes → Exportar JSON.';
        } else {
            data = { state, payments: buildPayments(state), fileName: String(file.name || ''), ...resolveDate(state, file) };
            error = '';
            clearPicks();
            window.scrollTo(0, 0);
        }
        rerender();
    };
    reader.onerror = () => { if (my === seq && open) { error = 'No se pudo leer el archivo.'; rerender(); } };
    reader.readAsText(file);
}

// --- Rendering ---

const fileInput = `<input type="file" id="hist-file" accept=".json,application/json" hidden>`;

const errorBox = () => error
    ? `<div role="alert" data-tour="hist-error" style="display:flex;gap:9px;align-items:flex-start;padding:10px 12px;border-radius:12px;background:#2a1518;border:1px solid #3a1e22;color:#fca5a5;font-size:12px;font-weight:600;line-height:1.45">
        <span style="flex:none;display:flex;margin-top:1px">${icon('close', { size: 14, sw: 2.6 })}</span><span>${esc(error)}</span></div>`
    : '';

// Sticky strip: back + persistent "solo lectura" chip (month once loaded).
function topStrip() {
    const chip = data ? monthLabel(data.date).replace(/^(\S{3})\S*/, '$1') : 'Solo lectura';
    return `<div style="position:sticky;top:0;z-index:5;background:#0e1113;padding:6px 0 8px;margin-top:-6px">
        <div data-tour="hist-banner" style="display:flex;align-items:center;gap:8px;padding:6px 6px 6px 4px;border-radius:13px;border:1px solid ${VIO_LINE};background:repeating-linear-gradient(-45deg,#18151f 0 9px,#15131b 9px 18px)">
            <button data-action="hist-back" style="display:flex;align-items:center;gap:3px;background:transparent;border:none;color:#c3cdd2;font-weight:700;font-size:13px;cursor:pointer;padding:5px 6px">${icon('back', { size: 18, sw: 2 })}Ejecución</button>
            <span style="margin-left:auto;display:inline-flex;align-items:center;gap:6px;min-width:0;padding:5px 10px;border-radius:99px;background:${VIO_BG};border:1px solid ${VIO_LINE};color:${VIO_SOFT};font-size:11px;font-weight:700;letter-spacing:.4px;white-space:nowrap">
                ${icon('lock', { size: 12, sw: 2.2 })}<span style="overflow:hidden;text-overflow:ellipsis">${data ? `${chip} · ` : ''}Mes anterior${data ? '' : ' · solo lectura'}</span>
            </span>
        </div>
    </div>`;
}

function emptyView() {
    const step = (n, html) => `<div style="display:flex;gap:11px;align-items:flex-start">
        <span class="num" style="flex:none;width:22px;height:22px;border-radius:7px;display:flex;align-items:center;justify-content:center;background:${VIO_BG};color:${VIO};font-size:11.5px;font-weight:700">${n}</span>
        <span style="font-size:12.5px;color:#c3cdd2;font-weight:600;line-height:1.5;padding-top:1px">${html}</span>
    </div>`;
    const b = t => `<b style="color:#fff">${t}</b>`;
    return `${topStrip()}
    <div data-tour="hist-empty" style="border:1px dashed #3a3354;border-radius:20px;padding:22px 18px;background:linear-gradient(160deg,#1a1726,#14161a 60%)">
        <div style="width:48px;height:48px;border-radius:15px;display:flex;align-items:center;justify-content:center;background:${VIO_BG};border:1px solid ${VIO_LINE};color:${VIO}">${icon('history', { size: 24, sw: 1.9 })}</div>
        <div style="font-size:17px;font-weight:700;margin-top:14px;letter-spacing:-.2px">Consulta un mes anterior</div>
        <div style="font-size:12.5px;color:#9aa7ad;font-weight:600;line-height:1.5;margin-top:5px">Carga el archivo JSON que exportaste antes de hacer ${b('Reset mes')} y verás la Ejecución de ese mes tal como quedó.</div>
        <div style="display:flex;flex-direction:column;gap:10px;margin-top:16px">
            ${step(1, `Antes de cerrar el mes: ${b('Ajustes → Exportar JSON')}.`)}
            ${step(2, `Haz ${b('Reset mes')} como siempre.`)}
            ${step(3, 'Cuando quieras revisarlo, carga ese archivo aquí.')}
        </div>
        <button data-action="hist-pick" data-tour="hist-load" style="width:100%;margin-top:18px;display:flex;align-items:center;justify-content:center;gap:8px;padding:13px;border-radius:13px;border:1px solid #4a3f78;background:#2a2342;color:#ede9fe;font-weight:700;font-size:14px;cursor:pointer">${icon('upload', { size: 17, sw: 2.2 })}Elegir archivo JSON</button>
        ${error ? `<div style="margin-top:10px">${errorBox()}</div>` : ''}
        <div style="display:flex;gap:8px;align-items:flex-start;margin-top:14px;font-size:11.5px;color:#7c8a92;font-weight:600;line-height:1.45">
            <span style="flex:none;display:flex;color:${AMBER};margin-top:1px">${icon('lock', { size: 13, sw: 2.2 })}</span>
            Solo lectura: no se guarda nada ni cambian tus datos. Al salir se descarta.
        </div>
        ${fileInput}
    </div>`;
}

const tile = (label, value, color, dot) => `<div style="flex:1;min-width:0;background:#121117;border:1px solid #262234;border-radius:12px;padding:9px 10px">
    <div style="display:flex;align-items:center;gap:5px;font-size:10.5px;color:#7c8a92;font-weight:700;white-space:nowrap"><span style="width:6px;height:6px;border-radius:50%;flex:none;background:${dot}"></span>${label}</div>
    <div class="num" style="font-size:15.5px;font-weight:700;color:${color};margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${value}</div>
</div>`;

const sectionHead = (title, right) => `<div style="display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin:0 2px 10px">
    <span style="font-size:13.5px;font-weight:700;color:#c3cdd2">${title}</span>
    <span class="num" style="font-size:11.5px;font-weight:700;color:#7c8a92;white-space:nowrap">${right}</span>
</div>`;

// Status marker: filled violet when picked, tinted check when done, dashed amber when not.
const mark = (done, round, picked) => picked
    ? `<span style="flex:none;width:20px;height:20px;border-radius:${round ? '50%' : '6px'};background:${VIO};color:#1a1530;display:flex;align-items:center;justify-content:center">${icon('check', { size: 12, sw: 3.2 })}</span>`
    : done
    ? `<span style="flex:none;width:20px;height:20px;border-radius:${round ? '50%' : '6px'};background:#2a2342;color:${VIO};display:flex;align-items:center;justify-content:center">${icon('check', { size: 12, sw: 3.2 })}</span>`
    : `<span style="flex:none;width:20px;height:20px;border-radius:${round ? '50%' : '6px'};border:1.5px dashed ${round ? '#4a555b' : AMBER}"></span>`;

const statusTag = (done, on, off) => `<span style="display:block;font-size:10px;font-weight:700;margin-top:1px;color:${done ? VIO : off === 'Pendiente' ? AMBER : '#7c8a92'}">${done ? on : off}</span>`;

function groupBreakdown(payments, executed, cards) {
    const isGasto = p => p.sourceType === 'Gasto extra' || p.sourceType === 'Recurrente';
    const groups = [
        ['Fijos', '#22d3ee', p => p.sourceType === 'Recurrente'],
        ['Extra', '#f43f5e', p => p.sourceType === 'Gasto extra'],
        ['Deuda', '#f97316', p => p.sourceType === 'Deuda'],
        ['Presupuestos', VIO, p => p.sourceType === 'Presupuesto'],
        ['Tarjetas', 'linear-gradient(135deg,#f97316 50%,#fbbf24 50%)', p => (p.sourceType === 'Deuda' && cards.includes(p.source)) || (isGasto(p) && p.tdc && cards.includes(p.tdc))]
    ];
    const rows = groups.map(([label, dot, f]) => {
        const items = payments.filter(f);
        const total = sum(items, p => p.amount);
        if (!total) return '';
        const ex = sum(items.filter(p => executed.includes(p.id)), p => p.amount);
        const pct = Math.round(ex / total * 100);
        return `<div style="padding:9px 0;border-top:1px solid #221f2c">
            <div style="display:flex;align-items:center;gap:8px;min-width:0">
                <span style="width:8px;height:8px;border-radius:50%;flex:none;background:${dot}"></span>
                <span style="font-size:12.5px;font-weight:700;color:#c3cdd2">${label}</span>
                ${label === 'Tarjetas' ? '<span style="font-size:10px;font-weight:600;color:#5f6d73">ya incluido arriba</span>' : ''}
                <span class="num" style="margin-left:auto;flex:none;font-size:12.5px;font-weight:700;color:#fff">${fmt0(ex)}<span style="color:#7c8a92;font-weight:600"> / ${fmt0(total)}</span></span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;margin-top:6px">
                <div class="bar-track" style="flex:1;height:5px;background:#24212e"><div style="width:${pct}%;height:100%;border-radius:99px;background:${VIO}"></div></div>
                <span class="num" style="flex:none;width:34px;text-align:right;font-size:10.5px;font-weight:700;color:${pct === 100 ? VIO : AMBER}">${pct}%</span>
            </div>
        </div>`;
    }).join('');
    if (!rows) return '';
    return `<div style="background:#15141b;border:1px solid #262234;border-radius:18px;padding:14px 16px 6px">
        <div style="font-size:13px;font-weight:700;color:#c3cdd2;margin-bottom:6px">Pagos por grupo <span style="font-size:11px;color:#7c8a92;font-weight:600">· ejecutado / total</span></div>
        ${rows}
    </div>`;
}

function loadedView() {
    const { state, payments, fileName, date, dateSource } = data;
    const { ingresos, appliedIncomes: applied, executedPayments: executed } = state;

    const totIngresos = sum(ingresos, i => i.cantidad);
    const totApplied = sum(ingresos.filter(i => applied.includes(i.id)), i => i.cantidad);
    const totPagos = sum(payments, p => p.amount);
    const totExecuted = sum(payments.filter(p => executed.includes(p.id)), p => p.amount);
    const pendiente = totPagos - totExecuted;
    const restante = totApplied - totExecuted;
    const nApplied = ingresos.filter(i => applied.includes(i.id)).length;
    const nExec = payments.filter(p => executed.includes(p.id)).length;
    const dateText = { export: 'exportado el', name: 'exportado el', file: 'archivo del' }[dateSource] + ' ' + shortDate(date);

    const header = `<div style="border:1px solid ${VIO_LINE};border-radius:20px;padding:16px 16px 14px;background:linear-gradient(150deg,#221d36,#16151c 70%)">
        <div style="display:flex;align-items:center;gap:6px;font-size:10.5px;font-weight:700;letter-spacing:1.1px;color:${AMBER}">${icon('history', { size: 13, sw: 2.2 })}MES ANTERIOR · SOLO LECTURA</div>
        <div class="num" style="font-size:26px;font-weight:700;letter-spacing:.2px;margin-top:6px">${monthLabel(date)}</div>
        <div style="font-size:11.5px;color:#9aa7ad;font-weight:600;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${dateText}${fileName ? ` · <span style="color:#7c8a92">${esc(fileName)}</span>` : ''}</div>
        <div style="display:flex;gap:8px;margin-top:14px">
            <button data-action="hist-pick" data-tour="hist-load" style="flex:1;display:flex;align-items:center;justify-content:center;gap:7px;padding:10px;border-radius:11px;border:1px solid #4a3f78;background:#2a2342;color:#ede9fe;font-weight:700;font-size:12.5px;cursor:pointer;white-space:nowrap">${icon('upload', { size: 15, sw: 2.2 })}Cargar otro mes</button>
            <button data-action="hist-close" style="flex:none;display:flex;align-items:center;justify-content:center;gap:6px;padding:10px 14px;border-radius:11px;border:1px solid #2a3237;background:#1c2226;color:#9aa7ad;font-weight:700;font-size:12.5px;cursor:pointer">${icon('close', { size: 14, sw: 2.4 })}Cerrar</button>
        </div>
        ${error ? `<div style="margin-top:10px">${errorBox()}</div>` : ''}
        ${fileInput}
    </div>`;

    const hero = `<div data-tour="hist-restante" style="background:#15141b;border:1px dashed #3a3354;border-radius:20px;padding:20px 16px 16px;text-align:center">
        <div style="font-size:12.5px;font-weight:600;color:#7c8a92">Monto restante por aplicar</div>
        <div class="num" style="font-size:42px;font-weight:700;letter-spacing:-1.5px;margin-top:2px;color:${restante >= 0 ? AMBER : '#f43f5e'}">${fmt(restante)}</div>
        <div style="font-size:11.5px;color:#7c8a92;font-weight:600">Ingresos aplicados − pagos ejecutados</div>
        <div style="display:flex;gap:7px;margin-top:16px;text-align:left">
            ${tile('Aplicado', fmt0(totApplied), VIO_SOFT, VIO)}
            ${tile('Ejecutado', fmt0(totExecuted), VIO_SOFT, VIO)}
            ${tile('Pendiente', fmt0(pendiente), pendiente > 0 ? AMBER : '#7c8a92', AMBER)}
        </div>
    </div>`;

    const row = (done, round, main, meta, amount, tag, pickId, picked) => `<div ${pickId != null ? `data-action="tap-payment" data-id="${esc(pickId)}" ` : ''}style="display:flex;align-items:center;gap:11px;border-radius:13px;padding:11px 13px;transition:all .12s;${pickId != null ? 'cursor:pointer;' : ''}background:${picked ? '#221d36' : done ? '#17151f' : '#141619'};border:1px ${picked ? `solid ${VIO}` : done ? 'solid #2a2540' : 'dashed #2e3236'}">
        ${mark(done, round, picked)}
        <div style="flex:1;min-width:0">
            <div style="font-size:13.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${main}</div>
            ${meta}
        </div>
        <div style="flex:none;text-align:right">
            <span class="num" style="display:block;font-size:14px;font-weight:700;color:${done ? '#fff' : '#c3cdd2'}">${amount}</span>${tag}
        </div>
    </div>`;

    const incomeRows = ingresos.length
        ? ingresos.map(i => {
            const ap = applied.includes(i.id);
            return row(ap, true, esc(i.descripcion),
                `<div style="font-size:11px;color:#7c8a92;font-weight:600;margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(i.categoria)}</div>`,
                fmt0(i.cantidad), statusTag(ap, 'Aplicado', 'No aplicado'));
        }).join('')
        : `<div style="font-size:12px;color:#5f6d73;padding:4px 2px">Ese mes no tenía ingresos.</div>`;

    const paymentRows = payments.length
        ? payments.map(p => {
            const ex = executed.includes(p.id);
            const meta = `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;margin-top:3px;min-width:0">
                <span style="width:7px;height:7px;border-radius:2px;flex:none;background:${p.color}"></span>
                <span style="font-size:10.5px;font-weight:700;color:${p.color};max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.source)}</span>
                <span style="font-size:9.5px;font-weight:600;color:#7c8a92;background:#0e1113;padding:1px 6px;border-radius:99px">${p.sourceType}</span>
                ${p.tdc ? tdcPill(p.tdc) : ''}
            </div>`;
            return row(ex, false, esc(p.desc), meta, fmt0(p.amount), statusTag(ex, 'Ejecutado', 'Pendiente'), p.id, sel.includes(p.id));
        }).join('')
        : `<div style="font-size:12px;color:#5f6d73;padding:4px 2px">Ese mes no tenía pagos.</div>`;

    return `${topStrip()}
    <div style="display:flex;flex-direction:column;gap:16px">
        ${header}
        ${hero}
        ${projectionHtml(state, payments, executed, applied)}
        ${groupBreakdown(payments, executed, state.tdcCategories)}
        <div data-tour="hist-ingresos">
            ${sectionHead('Ingresos', `${nApplied}/${ingresos.length} aplicados · ${fmt0(totApplied)} de ${fmt0(totIngresos)}`)}
            <div style="display:flex;flex-direction:column;gap:8px">${incomeRows}</div>
        </div>
        <div data-tour="hist-pagos">
            ${sectionHead(`Pagos <span style="color:#7c8a92;font-weight:600;font-size:12px">· toca para sumar</span>`, `${nExec}/${payments.length} ejecutados · ${fmt0(totPagos)}`)}
            <div style="display:flex;flex-direction:column;gap:8px">${paymentRows}</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;justify-content:center;font-size:11.5px;color:#5f6d73;font-weight:600;text-align:center;padding:2px 8px">
            <span style="flex:none;display:flex">${icon('lock', { size: 12, sw: 2.2 })}</span>Vista temporal: nada se guarda en tu app.
        </div>
        ${selectionBar(payments, executed)}
    </div>`;
}

// Same "Proyectar categoría" card as the live view, violet and read-only:
// any row (executed or not) can be picked to add it to the sum.
function projectionHtml(state, payments, executed, applied) {
    const r = renderProjection({
        state, payments, executed, applied, key: proj, expanded: projExpanded, selected: sel,
        theme: THEME, pickAll: true, cardStyle: 'background:#15141b;border-color:#262234'
    });
    proj = r.key;
    return r.html;
}

// Sticky sum of the picked charges (stays above the bottom bar on mobile).
function selectionBar(payments, executed) {
    const picked = payments.filter(p => sel.includes(p.id));
    if (!picked.length) return '';
    const total = sum(picked, p => p.amount);
    const ex = sum(picked.filter(p => executed.includes(p.id)), p => p.amount);
    return `<div class="hist-selbar" data-tour="hist-sel" style="position:sticky;z-index:6;display:flex;align-items:center;gap:12px;padding:12px 14px;border-radius:16px;background:#221d36;border:1px solid ${VIO};box-shadow:0 12px 30px -8px rgba(0,0,0,.7)">
        <div style="flex:1;min-width:0">
            <div style="font-size:11px;font-weight:700;color:${VIO_SOFT}">${picked.length} seleccionado${picked.length === 1 ? '' : 's'}</div>
            <div class="num" style="font-size:22px;font-weight:700;letter-spacing:-.5px;color:#fff;line-height:1.15">${fmt(total)}</div>
            <div style="font-size:10.5px;font-weight:600;color:#9aa7ad;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Ejecutado <b class="num" style="color:${VIO_SOFT}">${fmt0(ex)}</b> · Pendiente <b class="num" style="color:${AMBER}">${fmt0(total - ex)}</b></div>
        </div>
        <button data-action="hist-sel-clear" style="flex:none;padding:9px 13px;border-radius:11px;border:1px solid #4a3f78;background:#2a2342;color:#ede9fe;font-weight:700;font-size:12.5px;cursor:pointer">Limpiar</button>
    </div>`;
}

export function renderHistorial(el) {
    el.innerHTML = `<div data-tour="hist-view">${data ? loadedView() : emptyView()}</div>`;
}

// Registered before the live Ejecución listeners: while open, swallow events.
export function initHistorial(el, rerender) {
    el.addEventListener('click', (e) => {
        if (!open) return;
        e.stopImmediatePropagation();
        const chip = e.target.closest('[data-proj]');
        if (chip && data) { proj = proj === chip.dataset.proj ? '' : chip.dataset.proj; projExpanded = false; keepChips(el, rerender); return; }
        const btn = e.target.closest('[data-action]');
        if (!btn) return;
        const action = btn.dataset.action;
        if (action === 'hist-back' || action === 'hist-close') { resetHistorial(); rerender(); window.scrollTo(0, 0); }
        else if (action === 'hist-pick') el.querySelector('#hist-file')?.click();
        else if (data) onPick(action, btn, rerender);
    });
    el.addEventListener('change', (e) => {
        if (!open) return;
        e.stopImmediatePropagation();
        if (e.target.id === 'ej-projection') { proj = e.target.value; projExpanded = false; rerender(); return; }
        if (e.target.id !== 'hist-file') return;
        error = '';
        loadFile(e.target.files && e.target.files[0], rerender);
    });
}

// Rerender keeping the chip row's horizontal scroll (like the live view).
function keepChips(el, rerender) {
    const x = el.querySelector('#ej-proj-chips')?.scrollLeft || 0;
    rerender();
    const chips = el.querySelector('#ej-proj-chips');
    if (chips) chips.scrollLeft = x;
}

// Filter / pick actions on the loaded month (ids from the file may be any type).
function onPick(action, btn, rerender) {
    const el = btn.closest('#ejecucion-section') || document;
    const { state, payments } = data;
    if (action === 'tap-payment') {
        const p = payments.find(x => String(x.id) === btn.dataset.id);
        if (!p) return;
        sel = sel.includes(p.id) ? sel.filter(x => x !== p.id) : sel.concat(p.id);
    } else if (action === 'select-projection') {
        projectionItems(proj, payments, state).items.forEach(p => { if (!sel.includes(p.id)) sel.push(p.id); });
    } else if (action === 'proj-more') projExpanded = !projExpanded;
    else if (action === 'proj-clear') { proj = ''; projExpanded = false; }
    else if (action === 'hist-sel-clear') sel = [];
    else return;
    keepChips(el, rerender);
}
