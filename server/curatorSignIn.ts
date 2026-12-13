/** Stand-alone sign-in page for the curator panel: the panel's own code is only served to people allowed in. */
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

export function curatorSignInPage(signedInAs: string): string {
  const note = signedInAs
    ? `${escapeHtml(signedInAs)} can't open the curator panel. Sign in with a Curator or Administrator account.`
    : 'Sign in with a Curator or Administrator account.';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in - Yama Curator Panel</title>
<style>
  *{box-sizing:border-box} body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;background:#09090b;color:#e4e4e7;font:14px/1.5 system-ui,sans-serif}
  form{width:100%;max-width:360px;padding:24px;background:#111113;border:1px solid #27272a;border-radius:10px}
  h1{margin:0 0 4px;font-size:17px} p{margin:0 0 18px;color:#a1a1aa} label{display:block;margin-bottom:12px;font-size:12px;color:#a1a1aa}
  input{display:block;width:100%;margin-top:4px;padding:9px 10px;background:#09090b;border:1px solid #27272a;border-radius:6px;color:#fafafa;font:inherit;font-size:14px}
  input:focus{outline:none;border-color:#38bdf8} button{width:100%;padding:9px;border:0;border-radius:6px;background:#fafafa;color:#09090b;font:inherit;font-weight:600;cursor:pointer}
  button:disabled{opacity:.6} #error{margin:12px 0 0;color:#f87171} #error:empty{display:none}
</style></head><body>
<form><h1>Yama Curator Panel</h1><p>${note}</p>
<label>Email<input name="email" type="email" autocomplete="username" required autofocus></label>
<label>Password<input name="password" type="password" autocomplete="current-password" required></label>
<button>Sign in</button><p id="error" role="alert"></p></form>
<script>
  const form = document.querySelector('form'), button = document.querySelector('button'), error = document.querySelector('#error');
  form.addEventListener('submit', async event => {
    event.preventDefault(); error.textContent = ''; button.disabled = true;
    try {
      const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      if (res.ok) return location.reload();
      error.textContent = (await res.json().catch(() => ({}))).error || 'Could not sign in';
    } catch { error.textContent = 'Could not reach the server'; }
    button.disabled = false;
  });
</script></body></html>`;
}
