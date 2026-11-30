/* Browser UI. Uses textContent everywhere (never innerHTML) so stored URLs can't inject markup. */
(function () {
  'use strict';

  const { looksLikeUrl, buildShortUrl, formatClicks, truncate } = window.LinklyValidate;
  const form = document.getElementById('shorten-form');
  const input = document.getElementById('url-input');
  const message = document.getElementById('message');
  const result = document.getElementById('result');
  const list = document.getElementById('recent-list');
  const versionEl = document.getElementById('version');

  function showMessage(text, kind) {
    message.textContent = text;
    message.className = `message ${kind || ''}`.trim();
  }

  function linkRow(item) {
    const li = document.createElement('li');
    const shortUrl = buildShortUrl(window.location.origin, item.shortPath);

    const a = document.createElement('a');
    a.href = shortUrl;
    a.textContent = shortUrl.replace(/^https?:\/\//, '');
    a.rel = 'noopener noreferrer';
    a.target = '_blank';

    const target = document.createElement('span');
    target.className = 'target';
    target.textContent = truncate(item.url, 60);
    target.title = item.url;

    const clicks = document.createElement('span');
    clicks.className = 'clicks';
    clicks.textContent = formatClicks(item.clicks);

    li.append(a, target, clicks);
    return li;
  }

  async function loadRecent() {
    try {
      const res = await fetch('/api/links?limit=10');
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      list.replaceChildren(...data.items.map(linkRow));
      if (data.items.length === 0) {
        const li = document.createElement('li');
        li.className = 'empty';
        li.textContent = 'No links yet. Shorten your first one above.';
        list.append(li);
      }
    } catch (err) {
      showMessage(`Could not load recent links (${err.message}).`, 'error');
    }
  }

  async function loadVersion() {
    try {
      const [fe, be] = await Promise.all([
        fetch('/version.json').then((r) => r.json()),
        fetch('/api/health').then((r) => r.json()),
      ]);
      versionEl.textContent = `frontend ${fe.version} · backend ${be.version}`;
    } catch {
      versionEl.textContent = '';
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const url = input.value.trim();
    if (!looksLikeUrl(url)) {
      showMessage('Enter a full URL starting with http:// or https://', 'error');
      return;
    }
    showMessage('Shortening…');
    try {
      const res = await fetch('/api/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      if (!res.ok) {
        throw new Error(res.status === 400 ? 'That URL was rejected' : `HTTP ${res.status}`);
      }
      const link = await res.json();
      const shortUrl = buildShortUrl(window.location.origin, link.shortPath);
      result.hidden = false;
      result.querySelector('a').href = shortUrl;
      result.querySelector('a').textContent = shortUrl;
      showMessage('Done! Your short link is ready.', 'ok');
      input.value = '';
      await loadRecent();
    } catch (err) {
      showMessage(`Could not shorten: ${err.message}`, 'error');
    }
  });

  document.getElementById('copy-btn').addEventListener('click', async () => {
    const text = result.querySelector('a').textContent;
    try {
      await navigator.clipboard.writeText(text);
      showMessage('Copied to clipboard.', 'ok');
    } catch {
      showMessage('Copy failed - select the link and copy it manually.', 'error');
    }
  });

  loadRecent();
  loadVersion();
})();
