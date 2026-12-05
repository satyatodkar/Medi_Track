// Professional dropdowns in place of the phone's plain <select> pop-up lists.
// The real <select> stays in the page (visually hidden) and remains the source of truth:
// the app keeps reading and writing select.value, rebuilding its options and listening
// for "change", and the dropdown follows along automatically.
// Keyboard and screen readers: follows the WAI-ARIA "select-only combobox" pattern.

const instances = new Set();
let counter = 0;

const svg = (name, cls) => `<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="#i-${name}"></use></svg>`;

export function closeAllDropdowns() {
  let closed = false;
  for (const dropdown of instances) closed = dropdown.close() || closed;
  return closed;
}

export function enhanceSelects(root = document) {
  root.querySelectorAll('select:not([data-enhanced])').forEach(enhanceSelect);
}

export function enhanceSelect(select) {
  if (select.dataset.enhanced) return;
  select.dataset.enhanced = 'true';
  const id = select.id || `dropdown-${++counter}`;

  const wrap = document.createElement('div');
  wrap.className = 'dropdown';
  select.parentNode.insertBefore(wrap, select);
  wrap.appendChild(select);
  select.classList.add('dropdown-native');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'dropdown-button';
  button.id = `${id}-button`;
  button.setAttribute('role', 'combobox');
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', `${id}-list`);
  button.innerHTML = `<span class="dropdown-icon"></span><span class="dropdown-value"></span>${svg('chevron-down', 'dropdown-chevron')}`;

  const list = document.createElement('ul');
  list.className = 'dropdown-list';
  list.id = `${id}-list`;
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  wrap.append(button, list);

  // The visible label now names (and focuses) the dropdown button.
  const label = select.id ? document.querySelector(`label[for="${select.id}"]`) : null;
  if (label) {
    if (!label.id) label.id = `${id}-label`;
    label.htmlFor = button.id;
    button.setAttribute('aria-labelledby', label.id);
    list.setAttribute('aria-labelledby', label.id);
  } else if (select.getAttribute('aria-label')) {
    button.setAttribute('aria-label', select.getAttribute('aria-label'));
    list.setAttribute('aria-label', select.getAttribute('aria-label'));
  }

  let active = -1;
  let typed = '';
  let typedTimer = 0;
  const options = () => [...list.children];
  // An option's own icon shows in the list; the field's icon (data-icon on the select) only on the button.
  const optionIcon = option => option?.dataset.icon || '';
  const buttonIcon = option => option?.dataset.icon || select.dataset.icon || '';

  function build() {
    list.innerHTML = '';
    [...select.options].forEach((option, index) => {
      const item = document.createElement('li');
      item.id = `${id}-option-${index}`;
      item.className = 'dropdown-option';
      item.setAttribute('role', 'option');
      item.dataset.index = String(index);
      if (option.disabled) item.setAttribute('aria-disabled', 'true');
      const icon = optionIcon(option);
      item.innerHTML = `${icon ? svg(icon, 'dropdown-option-icon') : ''}<span class="dropdown-option-text"></span>${svg('check', 'dropdown-check')}`;
      item.querySelector('.dropdown-option-text').textContent = option.textContent;
      list.appendChild(item);
    });
    sync();
  }

  function sync() {
    const option = select.options[select.selectedIndex];
    button.querySelector('.dropdown-value').textContent = option ? option.textContent : '';
    const icon = buttonIcon(option);
    button.querySelector('.dropdown-icon').innerHTML = icon ? svg(icon, 'dropdown-option-icon') : '';
    options().forEach(item => item.setAttribute('aria-selected', String(Number(item.dataset.index) === select.selectedIndex)));
    button.disabled = select.disabled;
    wrap.classList.toggle('hidden', select.classList.contains('hidden'));
  }

  function setActive(index, scroll = true) {
    const items = options();
    if (!items.length) return;
    active = Math.max(0, Math.min(items.length - 1, index));
    items.forEach((item, i) => item.classList.toggle('active', i === active));
    button.setAttribute('aria-activedescendant', items[active].id);
    if (scroll) items[active].scrollIntoView({ block: 'nearest' });
  }

  function step(from, direction) {
    const items = options();
    for (let i = from + direction; i >= 0 && i < items.length; i += direction) {
      if (items[i].getAttribute('aria-disabled') !== 'true') return i;
    }
    return from;
  }

  function place() {
    wrap.classList.remove('drop-up');
    list.style.maxHeight = '';
    const rect = button.getBoundingClientRect();
    const viewport = window.visualViewport?.height || window.innerHeight;
    const below = viewport - rect.bottom - 12;
    const above = rect.top - 12;
    const wanted = Math.min(list.scrollHeight, 320);
    const up = below < wanted && above > below;
    wrap.classList.toggle('drop-up', up);
    list.style.maxHeight = `${Math.max(140, Math.min(320, up ? above : below))}px`;
  }

  function open() {
    if (button.disabled || !list.hidden) return;
    closeAllDropdowns();
    list.hidden = false;
    wrap.classList.add('open');
    button.setAttribute('aria-expanded', 'true');
    place();
    setActive(select.selectedIndex >= 0 ? select.selectedIndex : step(-1, 1));
  }

  function close() {
    if (list.hidden) return false;
    list.hidden = true;
    wrap.classList.remove('open', 'drop-up');
    button.setAttribute('aria-expanded', 'false');
    button.removeAttribute('aria-activedescendant');
    return true;
  }

  function choose(index) {
    const option = select.options[index];
    if (!option || option.disabled) return;
    const changed = select.selectedIndex !== index;
    select.selectedIndex = index;
    close();
    button.focus({ preventScroll: true });
    if (changed) {
      select.dispatchEvent(new Event('input', { bubbles: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  button.addEventListener('click', () => (list.hidden ? open() : close()));
  button.addEventListener('keydown', event => {
    const isOpen = !list.hidden;
    const key = event.key;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) { open(); return; }
      setActive(step(active, key === 'ArrowDown' ? 1 : -1));
    } else if (key === 'Home' || key === 'End') {
      if (!isOpen) return;
      event.preventDefault();
      setActive(key === 'Home' ? step(-1, 1) : step(options().length, -1));
    } else if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      if (isOpen) choose(active); else open();
    } else if (key === 'Escape') {
      if (isOpen) { event.preventDefault(); event.stopPropagation(); close(); }
    } else if (key === 'Tab') {
      close();
    } else if (key.length === 1 && /\S/.test(key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // Type-ahead: jump to the next option starting with the typed letters.
      clearTimeout(typedTimer);
      typed += key.toLowerCase();
      typedTimer = setTimeout(() => { typed = ''; }, 700);
      const texts = [...select.options].map(o => o.textContent.trim().toLowerCase());
      const start = isOpen ? active : select.selectedIndex;
      const order = [...texts.keys()].map(i => (start + 1 + i) % texts.length);
      const match = order.find(i => texts[i].startsWith(typed)) ?? order.find(i => texts[i].startsWith(key.toLowerCase()));
      if (match === undefined) return;
      if (isOpen) setActive(match); else choose(match);
    }
  });
  // Keep focus on the button while tapping an option.
  list.addEventListener('mousedown', event => event.preventDefault());
  list.addEventListener('click', event => {
    const item = event.target.closest('[role="option"]');
    if (item) choose(Number(item.dataset.index));
  });
  list.addEventListener('pointermove', event => {
    const item = event.target.closest('[role="option"]');
    if (item && Number(item.dataset.index) !== active) setActive(Number(item.dataset.index), false);
  });

  // Follow changes the app makes in code: select.value = ..., new options, hidden/disabled.
  const proto = HTMLSelectElement.prototype;
  for (const prop of ['value', 'selectedIndex']) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, prop);
    Object.defineProperty(select, prop, {
      configurable: true,
      get() { return descriptor.get.call(this); },
      set(value) { descriptor.set.call(this, value); sync(); }
    });
  }
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; build(); });
  }).observe(select, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'disabled', 'selected', 'label'] });
  select.addEventListener('change', sync);

  instances.add({ close, contains: node => wrap.contains(node), reposition: () => { if (!list.hidden) place(); } });
  build();
}

// Close when tapping elsewhere or when a dialog closes. When the screen size changes
// (for example the keyboard closing as a dropdown is tapped), only reposition it.
document.addEventListener('pointerdown', event => {
  for (const dropdown of instances) if (!dropdown.contains(event.target)) dropdown.close();
}, true);
document.addEventListener('close', () => closeAllDropdowns(), true);
window.addEventListener('resize', () => { for (const dropdown of instances) dropdown.reposition(); });
