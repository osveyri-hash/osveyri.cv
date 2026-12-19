const share = document.querySelector('#share');
const dialog = document.querySelector('dialog');
const link = dialog.querySelector('input');
const handle = document.querySelector('.handle');
const notice = document.querySelector('#notice');
const result = dialog.querySelector('[role="status"]');
document.querySelector('#year').textContent = new Date().getFullYear();

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement('textarea');
    field.value = text;
    field.readOnly = true;
    field.style.cssText = 'position:fixed;left:-200vw;top:0';
    const previous = document.activeElement;
    (dialog.open ? dialog : document.body).append(field);
    field.select();
    try { return document.execCommand('copy'); }
    catch { return false; }
    finally { field.remove(); previous.focus({ preventScroll: true }); }
  }
}

let timer;
handle.disabled = false;
handle.addEventListener('click', async () => {
  const nick = handle.textContent.trim();
  const copied = await copy(nick);
  clearTimeout(timer);
  notice.textContent = copied ? 'Ник скопирован' : 'Скопируйте ник: ' + nick;
  timer = setTimeout(() => { notice.textContent = ''; }, copied ? 2000 : 6000);
});
share.hidden = false;
share.addEventListener('click', () => {
  result.textContent = '';
  dialog.showModal();
});
dialog.querySelector('#close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right ||
      event.clientY < r.top || event.clientY > r.bottom) dialog.close();
});
link.addEventListener('click', () => link.select());
dialog.querySelector('#copy-url').addEventListener('click', async () => {
  if (await copy(link.value)) {
    result.textContent = 'Ссылка скопирована';
  } else {
    link.focus();
    link.select();
    result.textContent = 'Скопируйте выделенную ссылку вручную';
  }
});
