(function () {
  'use strict';

  /* ---------- mermaid 渲染 ---------- */
  function renderMermaid() {
    var nodes = document.querySelectorAll('.mermaid');
    if (!nodes.length || !window.mermaid) {
      if (nodes.length && !window.mermaid) {
        console.warn('[mermaid] mermaid.min.js 未加载，图形无法渲染');
      }
      return;
    }

    window.mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'loose',
      theme: 'default',
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
      flowchart: { useMaxWidth: true, htmlLabels: true },
      sequence: { useMaxWidth: true },
      er: { useMaxWidth: true },
    });

    window.mermaid.run({ nodes: Array.prototype.slice.call(nodes) }).catch(function (error) {
      console.error('[mermaid] 渲染失败', error);
      nodes.forEach(function (node) {
        if (node.querySelector && node.querySelector('svg')) return;
        var wrap = document.createElement('div');
        wrap.className = 'mermaid-error';
        wrap.textContent = '图形渲染失败：' + (error && error.message ? error.message : error);
        node.replaceWith(wrap);
      });
    });
  }

  /* ---------- 代码块复制 ---------- */
  function initCopyButtons() {
    document.querySelectorAll('.copy-btn').forEach(function (button) {
      button.addEventListener('click', function () {
        var block = button.closest('.code-block');
        var code = block && block.querySelector('code');
        if (!code) return;

        var text = code.innerText;
        var done = function () {
          var original = button.textContent;
          button.textContent = '已复制';
          setTimeout(function () {
            button.textContent = original;
          }, 1400);
        };

        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done, function () {});
        } else {
          var area = document.createElement('textarea');
          area.value = text;
          document.body.appendChild(area);
          area.select();
          try {
            document.execCommand('copy');
            done();
          } catch (error) {
            /* 忽略 */
          }
          document.body.removeChild(area);
        }
      });
    });
  }

  /* ---------- 目录高亮 ---------- */
  function initTocHighlight() {
    var toc = document.querySelector('.toc-list');
    if (!toc) return;

    var links = Array.prototype.slice.call(toc.querySelectorAll('a'));
    var map = {};
    links.forEach(function (link) {
      var id = decodeURIComponent(link.getAttribute('href').slice(1));
      var target = document.getElementById(id);
      if (target) map[id] = link;
    });

    var ids = Object.keys(map);
    if (!ids.length) return;

    var current = null;
    var update = function () {
      var offset = 100;
      var activeId = ids[0];
      for (var i = 0; i < ids.length; i += 1) {
        var element = document.getElementById(ids[i]);
        if (element && element.getBoundingClientRect().top <= offset) activeId = ids[i];
      }

      if (activeId === current) return;
      if (current && map[current] && map[current].parentElement) {
        map[current].parentElement.classList.remove('active');
      }
      current = activeId;
      if (map[current] && map[current].parentElement) {
        map[current].parentElement.classList.add('active');
      }
    };

    var scheduled = false;
    window.addEventListener(
      'scroll',
      function () {
        if (scheduled) return;
        scheduled = true;
        window.requestAnimationFrame(function () {
          scheduled = false;
          update();
        });
      },
      { passive: true }
    );
    update();
  }

  /* ---------- 移动端目录开关 ---------- */
  function initSidebarToggle() {
    var button = document.querySelector('.sidebar-toggle');
    var sidebar = document.getElementById('sidebar');
    if (!button || !sidebar) return;

    button.addEventListener('click', function () {
      sidebar.classList.toggle('open');
    });
  }

  /* ---------- 外链新窗口 ---------- */
  function initExternalLinks() {
    var host = window.location.hostname;
    document.querySelectorAll('.doc a[href^="http"]').forEach(function (link) {
      if (link.hostname && link.hostname !== host) {
        link.setAttribute('target', '_blank');
        link.setAttribute('rel', 'noopener noreferrer');
      }
    });
  }

  function boot() {
    renderMermaid();
    initCopyButtons();
    initTocHighlight();
    initSidebarToggle();
    initExternalLinks();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
