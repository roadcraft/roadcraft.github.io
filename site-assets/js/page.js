/* RoadCraft Tools landing page:
   1. Two-tool Suite Switcher (Save Editor | Pak Editor) synced with header CTAs & Source Viewer
   2. Unified interactive screenshot stage tabs (Save Editor 6 tabs & Pak Editor 4 tabs)
   3. Copy-to-clipboard buttons & section scroll-spy
*/
(function () {
  'use strict';

  var TOOLS = {
    save: {
      title: 'RoadCraft Save Editor',
      github: 'https://github.com/RifaiV/roadcraft-save-editor',
      releases: 'https://github.com/RifaiV/roadcraft-save-editor/releases',
      download: 'https://github.com/RifaiV/roadcraft-save-editor/releases/latest',
      downloadLabel: 'Download Save Editor',
      exe: 'RoadCraft SaveEditor.exe',
      repoSlug: 'roadcraft-save-editor',
      logo: 'https://raw.githubusercontent.com/RifaiV/roadcraft-save-editor/refs/heads/main/assets/ui/logo.png',
      repoName: 'Save Editor',
    },
    pak: {
      title: 'RoadCraft Pak Editor',
      github: 'https://github.com/RifaiV/roadcraft-pak-editor',
      releases: 'https://github.com/RifaiV/roadcraft-pak-editor/releases',
      download: 'https://github.com/RifaiV/roadcraft-pak-editor/releases/latest',
      downloadLabel: 'Download Pak Editor',
      exe: 'RoadCraft PakEditor.exe',
      repoSlug: 'roadcraft-pak-editor',
      logo: 'https://raw.githubusercontent.com/RifaiV/roadcraft-pak-editor/refs/heads/main/assets/logo.png',
      repoName: 'Pak Editor',
    },
  };

  var toolTabs = Array.prototype.slice.call(document.querySelectorAll('[data-tool-tab]'));
  var toolPanels = Array.prototype.slice.call(document.querySelectorAll('[data-tool-panel]'));
  var hdrLogo = document.getElementById('hdrLogo');
  var hdrGithub = document.getElementById('hdrGithub');
  var hdrDownload = document.getElementById('hdrDownload');
  var installDownload = document.getElementById('installDownload');
  var installDownloadLbl = document.getElementById('installDownloadLbl');
  var installExe1 = document.getElementById('installExe1');
  var installExe2 = document.getElementById('installExe2');
  var installOutExe = document.getElementById('installOutExe');
  var installRelLink = document.getElementById('installRelLink');
  var installRepoLink = document.getElementById('installRepoLink');
  var installCloneBtn = document.getElementById('installCloneBtn');
  var installCloneRepo = document.getElementById('installCloneRepo');
  var installCloneCd = document.getElementById('installCloneCd');

  function syncCodeViewerRepo(repoName) {
    var btns = document.querySelectorAll('#cvRepos button');
    for (var i = 0; i < btns.length; i++) {
      if ((btns[i].textContent || '').trim() === repoName) {
        if (btns[i].getAttribute('aria-pressed') !== 'true') {
          btns[i].click();
        }
        break;
      }
    }
  }

  function setActiveTool(key, opts) {
    opts = opts || {};
    if (!TOOLS[key]) key = 'save';
    var cfg = TOOLS[key];

    toolTabs.forEach(function (btn) {
      var active = btn.getAttribute('data-tool-tab') === key;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    toolPanels.forEach(function (panel) {
      panel.hidden = panel.getAttribute('data-tool-panel') !== key;
    });

    if (hdrLogo) hdrLogo.src = cfg.logo;
    if (hdrGithub) hdrGithub.href = cfg.github;
    if (hdrDownload) hdrDownload.href = cfg.download;
    if (installDownload) installDownload.href = cfg.download;
    if (installDownloadLbl) installDownloadLbl.textContent = cfg.downloadLabel;
    if (installExe1) installExe1.textContent = cfg.exe;
    if (installExe2) installExe2.textContent = cfg.exe;
    if (installOutExe) installOutExe.textContent = 'dist/' + cfg.exe;
    if (installRelLink) installRelLink.href = cfg.releases;
    if (installRepoLink) installRepoLink.href = cfg.github;
    if (installCloneRepo) installCloneRepo.textContent = 'git clone ' + cfg.github + '.git';
    if (installCloneCd) installCloneCd.textContent = 'cd ' + cfg.repoSlug;
    if (installCloneBtn) {
      installCloneBtn.setAttribute(
        'data-copy',
        'git clone ' + cfg.github + '.git\ncd ' + cfg.repoSlug + '\npip install -r requirements.txt\npython main.py'
      );
    }
    document.title = cfg.title + ' — RoadCraft Tools';

    syncCodeViewerRepo(cfg.repoName);

    if (opts.scrollTop) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    if (opts.updateHash && window.history && window.history.replaceState) {
      var targetHash = key === 'pak' ? '#pak-editor' : '#top';
      try { window.history.replaceState(null, '', targetHash); } catch (e) {}
    }
  }

  toolTabs.forEach(function (btn) {
    btn.addEventListener('click', function () {
      setActiveTool(btn.getAttribute('data-tool-tab'), { scrollTop: true, updateHash: true });
    });
  });

  var initial = 'save';
  var qs = window.location.search || '';
  var hs = (window.location.hash || '').toLowerCase();
  if (qs.indexOf('tool=pak') !== -1 || hs === '#pak' || hs === '#pak-editor') {
    initial = 'pak';
  }
  setActiveTool(initial, { scrollTop: false, updateHash: false });

  // Unified Save Editor stage ([data-stage="save"])
  Array.prototype.forEach.call(document.querySelectorAll('[data-stage]'), function (stage) {
    var tabs = Array.prototype.slice.call(stage.querySelectorAll('[data-stage-tab]'));
    var imgEl = stage.querySelector('[data-stage-img-el]');
    var linkEl = stage.querySelector('[data-stage-link]');
    var zoomEl = stage.querySelector('[data-stage-zoom]');
    var titleEl = stage.querySelector('[data-stage-title-el]');
    var descEl = stage.querySelector('[data-stage-desc-el]');

    tabs.forEach(function (btn) {
      btn.addEventListener('click', function () {
        tabs.forEach(function (b) {
          var on = b === btn;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        var img = btn.getAttribute('data-stage-img');
        var ttl = btn.getAttribute('data-stage-title');
        var dsc = btn.getAttribute('data-stage-desc');
        if (imgEl && img) { imgEl.src = img; imgEl.alt = ttl || ''; }
        if (linkEl && img) linkEl.href = img;
        if (zoomEl && img) zoomEl.href = img;
        if (titleEl && ttl) titleEl.textContent = ttl;
        if (descEl && dsc) descEl.textContent = dsc;
      });
    });
  });

  // Pak Editor stage ([data-pak-tab])
  var pakTabs = Array.prototype.slice.call(document.querySelectorAll('[data-pak-tab]'));
  var pakImg = document.getElementById('pakStageImg');
  var pakLink = document.getElementById('pakStageLink');
  var pakZoom = document.getElementById('pakStageZoom');
  var pakTitle = document.getElementById('pakStageTitle');
  var pakDesc = document.getElementById('pakStageDesc');

  pakTabs.forEach(function (btn) {
    btn.addEventListener('click', function () {
      pakTabs.forEach(function (b) {
        var on = b === btn;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      var img = btn.getAttribute('data-pak-img');
      var ttl = btn.getAttribute('data-pak-title');
      var dsc = btn.getAttribute('data-pak-desc');
      if (pakImg && img) { pakImg.src = img; pakImg.alt = 'RoadCraft Pak Editor — ' + ttl; }
      if (pakLink && img) pakLink.href = img;
      if (pakZoom && img) pakZoom.href = img;
      if (pakTitle && ttl) pakTitle.textContent = ttl;
      if (pakDesc && dsc) pakDesc.textContent = dsc;
    });
  });

  // Copy buttons (previously handled by site.js)
  var copyStatus = document.getElementById('copyStatus');
  Array.prototype.forEach.call(document.querySelectorAll('[data-copy]'), function (btn) {
    btn.addEventListener('click', function () {
      var val = btn.getAttribute('data-copy') || '';
      if (!val || !navigator.clipboard) return;
      navigator.clipboard.writeText(val).then(function () {
        var orig = btn.textContent;
        btn.textContent = 'Copied';
        if (copyStatus) copyStatus.textContent = 'Copied to clipboard';
        setTimeout(function () { btn.textContent = orig; }, 1600);
      });
    });
  });

  // Scroll-spy for top nav
  if (!('IntersectionObserver' in window)) return;
  var links = {};
  Array.prototype.forEach.call(document.querySelectorAll('.site-nav a[href^="#"]'), function (a) {
    links[a.getAttribute('href').slice(1)] = a;
  });

  var visible = {};
  var observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) { visible[e.target.id] = e.isIntersecting; });
    var current = null;
    Object.keys(links).forEach(function (id) { if (!current && visible[id]) current = id; });
    Object.keys(links).forEach(function (id) {
      if (id === current) links[id].setAttribute('aria-current', 'location');
      else links[id].removeAttribute('aria-current');
    });
  }, { rootMargin: '-35% 0px -60% 0px' });

  Object.keys(links).forEach(function (id) {
    var section = document.getElementById(id);
    if (section) observer.observe(section);
  });
})();
