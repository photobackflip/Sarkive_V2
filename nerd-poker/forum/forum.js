'use strict';

(() => {
  const siteContainer = document.querySelector('#nerd-poker-forum-content');
  let container = document.querySelector('#ipsLayout_content');
  const archiveBase = new URL(siteContainer ? 'nerd-poker/forum/' : './', document.baseURI);
  const forumName = 'Nerd Poker Forums';
  let forumBody = document.body;
  let topic, page, sort, bridge;
  let mountRequest;
  let renderRequest = 0;
  const pageMarkup = window.NERD_POKER_FORUM_PAGES = Object.create(null);
  const pendingScripts = new Map();

  function loadArchiveScript(path) {
    if (pendingScripts.has(path)) return pendingScripts.get(path);
    const script = document.createElement('script');
    script.src = new URL(path, archiveBase);
    const request = new Promise((resolve, reject) => {
      script.onload = resolve;
      script.onerror = () => reject(new Error('Could not load ' + path));
      document.head.append(script);
    }).finally(() => {
      script.remove();
      pendingScripts.delete(path);
    });
    pendingScripts.set(path, request);
    return request;
  }

  async function loadForumIndex() {
    if (!window.FORUM_ARCHIVE) await loadArchiveScript('forum-index.js');
    return window.FORUM_ARCHIVE;
  }

  async function loadForumPage(key) {
    if (!Object.hasOwn(pageMarkup, key)) await loadArchiveScript('pages/' + key + '.js');
    const markup = pageMarkup[key];
    if (typeof markup !== 'string') throw new Error('Forum page data is missing');
    return markup;
  }

  function loadStylesheet(parent, href) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    return new Promise((resolve, reject) => {
      link.onload = () => resolve(link.sheet);
      link.onerror = () => {
        link.remove();
        reject(new Error('Could not load forum stylesheet: ' + href));
      };
      parent.append(link);
    });
  }

  function scopeDocumentSelectors(rules) {
    for (const rule of rules) {
      if (rule.selectorText) {
        const selector = rule.selectorText.replace(
          /(^|[ ,>+~(])(html|body)(?=[ .:#\[>,+~)]|$)/g,
          (_, prefix, tag) => prefix + (tag === 'html' ? 'nerd-poker-document' : 'nerd-poker-body')
        );
        if (selector !== rule.selectorText) rule.selectorText = selector;
      }
      if (rule.cssRules) scopeDocumentSelectors(rule.cssRules);
    }
  }

  function mount() {
    if (mountRequest) return mountRequest;
    const root = siteContainer.shadowRoot || siteContainer.attachShadow({ mode: 'open' });
    // Use the archived document's original styles and body attributes, scoped to the forum.
    const loading = document.createElement('slot');
    root.replaceChildren(loading);
    mountRequest = fetch(new URL('index.html', archiveBase)).then(async (response) => {
      if (!response.ok) throw new Error('Could not load the archived forum document');
      const archiveDocument = new DOMParser().parseFromString(await response.text(), 'text/html');
      const links = [...archiveDocument.querySelectorAll('link[rel="stylesheet"]')];
      const styles = links.map((link) => loadStylesheet(root, new URL(link.getAttribute('href'), archiveBase)));
      const fonts = new URL('local-fonts.css', archiveBase).href;
      // Fonts declared in a shadow stylesheet are unavailable in some browsers.
      if (!document.head.querySelector('link[href="' + fonts + '"]')) {
        styles.push(loadStylesheet(document.head, fonts));
      }
      const sheets = await Promise.all(styles);
      for (const sheet of sheets.slice(0, links.length)) scopeDocumentSelectors(sheet.cssRules);

      const shell = document.createElement('nerd-poker-document');
      for (const attribute of archiveDocument.documentElement.attributes) shell.setAttribute(attribute.name, attribute.value);
      forumBody = document.createElement('nerd-poker-body');
      for (const attribute of archiveDocument.body.attributes) forumBody.setAttribute(attribute.name, attribute.value);
      shell.style.display = 'block';
      forumBody.style.display = 'block';
      forumBody.style.background = 'transparent';
      forumBody.style.filter = 'none';
      container = document.createElement('div');
      container.id = 'ipsLayout_content';
      container.textContent = 'Loading the forum…';
      forumBody.append(container);
      shell.append(forumBody);
      const breadcrumbStyles = document.createElement('style');
      breadcrumbStyles.textContent = `
        .ipsApp_front .ipsBreadcrumb { display: block; }
        .ipsApp_front .ipsBreadcrumb_top {
          position: sticky;
          top: 0;
          z-index: 2;
          margin: 0 0 4px;
          padding: 6px 0;
          background: var(--background);
          opacity: 1;
        }
        .ipsBreadcrumb_top > ul { opacity: 0.6; }
        #ipsLayout_mainArea { padding-top: 2px; }
        .ipsApp_front .ipsBreadcrumb li i { display: inline-block; }
        @media (max-width: 980px) {
          .ipsBreadcrumb > ul { display: flex; flex-wrap: wrap; }
          .ipsBreadcrumb > ul > li {
            height: auto;
            max-width: 100%;
            line-height: 1.4;
            white-space: normal;
            overflow-wrap: anywhere;
          }
        }
      `;
      root.append(breadcrumbStyles, shell);
      loading.remove();
      bindControls();
    }).catch((error) => {
      mountRequest = null;
      root.replaceChildren(loading);
      throw error;
    });
    return mountRequest;
  }
  const sortModes = new Set(['title', 'start_date', 'last_real_post', 'views', 'posts']);

  function route(number) {
    const query = new URLSearchParams();
    if (topic !== '0') query.set('topic', topic);
    if (number > 1) query.set('page', number);
    if (topic === '0' && sortModes.has(sort)) query.set('sort', sort);
    return 'index.html' + (query.size ? '?' + query : '');
  }

  function updateSortedListingControls() {
    for (const item of container.querySelectorAll('[data-ipsmenuvalue]')) {
      item.classList.toggle('ipsMenu_itemChecked', item.dataset.ipsmenuvalue === sort);
    }
    for (const anchor of container.querySelectorAll('.ipsPagination a[data-page]')) {
      anchor.href = route(Number(anchor.dataset.page));
    }
  }

  function populateQuotes() {
    for (const citation of container.querySelectorAll('[data-v2-quote]')) {
      const author = citation.dataset.v2Quote;
      const timestamp = Number(citation.dataset.v2Time);
      const time = timestamp && new Date(timestamp * 1000);
      const label = time
        ? 'On ' + time.toLocaleDateString('en-US', { timeZone: 'UTC' }) + ' at ' +
          time.toLocaleTimeString('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }) +
          ', ' + author + ' said:'
        : author + ' said:';
      const toggle = document.createElement('a');
      toggle.href = '#';
      toggle.dataset.action = 'toggleQuote';
      toggle.setAttribute('aria-label', 'Toggle quote');
      toggle.setAttribute('aria-expanded', 'true');
      citation.append(toggle, ' ');
      const source = document.createElement(citation.dataset.v2Post ? 'a' : 'span');
      if (citation.dataset.v2Post) source.setAttribute('href', citation.dataset.v2Post);
      source.textContent = label;
      citation.append(source);
    }
  }

  function showUnavailableImage(image) {
    const label = document.createElement('span');
    label.className = 'v2-missing-image';
    const description = image.alt.trim();
    label.textContent = description ? 'Image unavailable — ' + description : 'Image unavailable';
    image.replaceWith(label);
  }

  const forumElements = new Set('a article aside blockquote br div em form h1 h2 h3 h4 header hr i img input li main nav ol p pre section span strong sub sup time ul'.split(' '));
  const forumAttributes = new Set(('alt aria-expanded aria-hidden aria-label class data-cite data-ipsmenuvalue data-ipsquote-contentcommentid data-ipsquote-timestamp data-page data-pages data-role data-rowid data-v2-menu data-v2-post data-v2-quote data-v2-time '
    + 'datetime href id loading max min name placeholder rel src style target title type value').split(' '));
  const forumStyles = new Set(['--avatar-hue', 'color', 'font-size', 'margin-left', 'font-family', 'text-decoration', 'text-align', 'width', 'list-style-type']);

  function prepareForumMarkup(fragment) {
    for (const node of fragment.querySelectorAll('*')) {
      if (!forumElements.has(node.localName)) {
        node.remove();
        continue;
      }
      for (const attribute of [...node.attributes]) {
        if (!forumAttributes.has(attribute.name)) node.removeAttribute(attribute.name);
      }
      for (const property of [...node.style]) {
        if (!forumStyles.has(property)) node.style.removeProperty(property);
      }

      const source = node.getAttribute('src');
      if (source && node.localName === 'img') {
        if (/^(media|theme)\/[a-z0-9_.-]+$/i.test(source)) node.src = new URL(source, archiveBase);
        else if (source !== 'missing-media') node.removeAttribute('src');
      } else {
        node.removeAttribute('src');
      }
      for (const attribute of ['href', 'data-v2-post']) {
        const value = node.getAttribute(attribute);
        if (value && !/^(?:https?:\/\/|#|index\.html(?:[?#]|$)|media\/[a-z0-9_.-]+$)/i.test(value)) {
          node.removeAttribute(attribute);
        }
      }
      if (node.localName === 'form' && node.dataset.role !== 'pageJump') node.remove();
      if (node.localName === 'input' && !['number','submit'].includes(node.type)) node.remove();
    }
  }

  function mountPage(markup) {
    const template = document.createElement('template');
    template.innerHTML = markup;
    const content = template.content;
    if (siteContainer) {
      prepareForumMarkup(content);
      const wrapper = content.querySelector('#ipsLayout_contentWrapper');
      if (wrapper) wrapper.style.background = 'transparent';
    }
    if (topic === '0') {
      const heading = content.querySelector('.ipsType_pageTitle');
      if (heading) heading.textContent = forumName;
    }
    for (const label of content.querySelectorAll('.ipsBreadcrumb li:first-child span')) {
      if (label.firstChild?.nodeType === Node.TEXT_NODE) {
        label.firstChild.textContent = label.firstChild.textContent.replace('Nerd Poker', forumName);
      }
    }
    if (bridge?.episode) {
      for (const list of content.querySelectorAll('.ipsBreadcrumb [data-role="breadcrumbList"]')) {
        const item = document.createElement('li');
        const link = document.createElement('a');
        const label = document.createElement('span');
        const separator = document.createElement('i');
        separator.className = 'fa fa-angle-right';
        separator.setAttribute('aria-hidden', 'true');
        label.append(bridge.episode.label + ' ', separator);
        link.href = bridge.episode.href;
        link.setAttribute('data-sarkive-forum', '');
        link.append(label);
        item.append(link);
        list.prepend(item);
      }
    }
    for (const image of content.querySelectorAll('[data-role="commentContent"] img')) {
      if (image.getAttribute('src') === 'missing-media') showUnavailableImage(image);
      else image.addEventListener('error', () => showUnavailableImage(image), { once: true });
    }
    container.replaceChildren(content);
  }

  let openMenu;
  function closeMenu() {
    if (!openMenu) return;
    openMenu.menu.classList.add('ipsHide');
    openMenu.button.setAttribute('aria-expanded', 'false');
    openMenu = null;
  }

  function bindControls() {
    container.addEventListener('click', event => {
      const toggle = event.target.closest('[data-action="toggleQuote"]');
      if (toggle) {
        event.preventDefault();
        const citation = toggle.parentElement;
        const expanded = toggle.getAttribute('aria-expanded') === 'true';
        citation.classList.toggle('ipsQuote_open', !expanded);
        citation.classList.toggle('ipsQuote_closed', expanded);
        toggle.setAttribute('aria-expanded', String(!expanded));
        for (const child of [...citation.parentElement.children].slice(1)) child.hidden = expanded;
        return;
      }
      const button = event.target.closest('[data-v2-menu]');
      if (button) {
        const menu = container.querySelector('#' + CSS.escape(button.dataset.v2Menu));
        if (!menu) return;
        event.preventDefault();
        const wasOpen = openMenu?.button === button;
        closeMenu();
        if (wasOpen) return;
        menu.classList.remove('ipsHide');
        button.setAttribute('aria-expanded', 'true');
        const anchor = button.getBoundingClientRect();
        menu.style.position = 'fixed';
        menu.style.top = anchor.bottom + 'px';
        menu.style.left = Math.max(0, Math.min(anchor.left, innerWidth - menu.offsetWidth - 5)) + 'px';
        openMenu = { button, menu };
      } else if (!openMenu?.menu.contains(event.target)) closeMenu();

      const link = event.target.closest('a[data-sarkive-forum]');
      if (link && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        bridge.navigate(link.hash);
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && openMenu) {
        openMenu.button.focus();
        closeMenu();
      }
    });
    container.addEventListener('submit', event => {
      if (!event.target.matches('[data-role="pageJump"]')) return;
      event.preventDefault();
      const destination = new URL(route(Number(new FormData(event.target).get('page'))), archiveBase);
      if (bridge) bridge.navigate(new URL(bridge.href(destination)).hash);
      else location.href = destination.href;
    });
  }

  async function render(params, fragment, navigation) {
    const ticket = ++renderRequest;
    const href = location.href;
    const isCurrent = () => ticket === renderRequest && location.href === href;
    closeMenu();

    const requestedTopic = params.get('topic') || '0';
    const requestedSort = params.get('sort');
    const sorted = requestedTopic === '0' && sortModes.has(requestedSort);
    const comment = /^#(?:comment-|elComment_)(\d+)$/.exec(fragment)?.[1];
    const shell = siteContainer ? mount() : Promise.resolve();
    let archive, requestedPage, markup;
    try {
      [, archive] = await Promise.all([shell, loadForumIndex()]);
      if (!isCurrent()) return;
      const post = comment && archive.posts[comment];
      requestedPage = post && String(post[0]) === requestedTopic ? post[1] : Number(params.get('page') || 1);
      const key = requestedTopic + '/' + requestedPage;
      if (archive.pages.includes(key)) {
        markup = await loadForumPage(sorted ? key + '-' + requestedSort : key);
      }
    } catch {
      await shell.catch(() => {});
      if (!isCurrent()) return;
      const target = container || siteContainer;
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Try again';
      retry.addEventListener('click', () => render(params, fragment, navigation), { once: true });
      target.replaceChildren('The forum page could not load. ', retry);
      return;
    }
    if (!isCurrent()) return;

    bridge = navigation;
    topic = requestedTopic;
    sort = requestedSort;
    page = requestedPage;
    if (markup) {
      const title = topic === '0' ? forumName : archive.topics[topic] + ' - ' + forumName;
      forumBody.dataset.pagecontroller = topic === '0' ? 'forums' : 'topic';
      document.title = siteContainer ? 'The Sarkive | ' + title : title;
      mountPage(markup);
      if (sorted) updateSortedListingControls();
      populateQuotes();
    } else {
      document.title = siteContainer ? 'The Sarkive | ' + forumName : forumName;
      container.textContent = 'This archived page is unavailable. ';
      const home = document.createElement('a');
      home.href = 'index.html';
      home.textContent = 'Forum index';
      container.append(home);
    }

    if (bridge) {
      for (const link of container.querySelectorAll('a[href^="index.html"]')) {
        link.href = bridge.href(new URL(link.getAttribute('href'), archiveBase));
        link.removeAttribute('target');
        link.setAttribute('data-sarkive-forum', '');
      }
      for (const link of container.querySelectorAll('a[href^="media/"]')) {
        link.href = new URL(link.getAttribute('href'), archiveBase);
      }
      for (const link of container.querySelectorAll('a[target="_blank"]')) {
        link.rel = 'noopener noreferrer';
      }
    }
    const scroller = siteContainer || window;
    scroller.scrollTo({ top: navigation?.scrollTop || 0, behavior: 'instant' });
    if (comment && !navigation?.scrollTop) {
      document.fonts.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!isCurrent()) return;
        const target = container.querySelector('#comment-' + comment);
        if (!target) return;
        const viewportTop = siteContainer?.getBoundingClientRect().top || 0;
        const breadcrumbHeight = siteContainer
          ? container.querySelector('.ipsBreadcrumb_top')?.getBoundingClientRect().height || 0
          : 0;
        const current = siteContainer?.scrollTop ?? window.scrollY;
        const top = current + target.getBoundingClientRect().top - viewportTop - breadcrumbHeight - 12;
        scroller.scrollTo({ top, behavior: 'instant' });
      })));
    }
  }

  window.NERD_POKER_FORUM = { render };
  if (!siteContainer) {
    bindControls();
    render(new URLSearchParams(location.search), location.hash);
  }
})();
