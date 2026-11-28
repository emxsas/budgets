// "Hay una versión nueva": index.html may stay in the browser cache for a few
// minutes after a deploy, so compare the stamped version with version.json
// (fetched bypassing every cache) and offer a reload. No-op in local dev,
// where the version placeholder is not stamped.
const current = document.querySelector('meta[name="app-version"]')?.content || '';
let shown = false;

async function check() {
    if (shown || !current || current.startsWith('__')) return;
    try {
        const r = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!r.ok) return;
        const { v } = await r.json();
        if (v && v !== current) show();
    } catch (e) { /* offline: try again later */ }
}

function show() {
    shown = true;
    const bar = document.createElement('div');
    bar.className = 'update-bar';
    bar.setAttribute('role', 'status');
    bar.innerHTML = `<span style="flex:1;min-width:0">Hay una versión nueva de la app.</span>
        <button type="button" style="flex:none;border:none;border-radius:10px;padding:8px 12px;font-weight:700;font-size:12.5px;cursor:pointer;background:linear-gradient(135deg,#34d399,#22d3ee);color:#06231a">Actualizar</button>`;
    bar.querySelector('button').addEventListener('click', () => location.reload());
    document.body.appendChild(bar);
}

export function initUpdateCheck() {
    check();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
}
