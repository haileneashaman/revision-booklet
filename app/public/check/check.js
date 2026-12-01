// Stage 0 browser check for the Revision Booklet Tool.
// Classic script (not a module) so it runs from file:// as well as https://.
// Makes no network requests: the one external fetch below is expected to be
// blocked by the Content-Security-Policy before anything is sent.
(function () {
  'use strict';

  var results = [];
  var cspViolations = [];

  document.addEventListener('securitypolicyviolation', function (e) {
    cspViolations.push(e.violatedDirective + ' blocked ' + (e.blockedURI || 'inline'));
  });

  function add(name, status, detail) {
    results.push({ name: name, status: status, detail: detail || '' });
    render();
  }

  function render() {
    var tbody = document.getElementById('results');
    tbody.textContent = '';
    results.forEach(function (r) {
      var tr = document.createElement('tr');
      [r.name, r.status, r.detail].forEach(function (text, i) {
        var td = document.createElement('td');
        td.textContent = text;
        if (i === 1) td.className = r.status === 'PASS' ? 'pass' : r.status === 'FAIL' ? 'fail' : 'info';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    updateSummary();
  }

  var manual = { picker: 'not tried', download: 'not tried' };

  function updateSummary() {
    var lines = [
      'Booklet tool browser check',
      'Date: ' + new Date().toISOString(),
      'Address type: ' + location.protocol.replace(':', ''),
      'Browser: ' + navigator.userAgent,
      ''
    ];
    results.forEach(function (r) {
      lines.push(r.status + '  ' + r.name + (r.detail ? '  (' + r.detail + ')' : ''));
    });
    lines.push('');
    lines.push('File picker: ' + manual.picker);
    lines.push('PDF download button: ' + manual.download);
    if (cspViolations.length) lines.push('CSP blocks seen: ' + cspViolations.join('; '));
    document.getElementById('summary').value = lines.join('\n');
  }

  function withTimeout(promise, ms) {
    return Promise.race([
      promise,
      new Promise(function (_, reject) {
        setTimeout(function () { reject(new Error('timed out after ' + ms + ' ms')); }, ms);
      })
    ]);
  }

  function workerSum(worker) {
    return withTimeout(new Promise(function (resolve, reject) {
      worker.onmessage = function (e) { resolve(e.data); };
      worker.onerror = function (e) { reject(new Error(e.message || 'worker error')); };
      worker.postMessage({ a: 2, b: 3 });
    }), 3000).then(function (v) {
      worker.terminate();
      if (v !== 5) throw new Error('unexpected reply ' + v);
    }, function (err) {
      worker.terminate();
      throw err;
    });
  }

  // ---- Automatic checks ----

  function checkScripts() {
    add('Scripts run', 'PASS', 'address type: ' + location.protocol.replace(':', ''));
  }

  function checkModules() {
    // Give the module script a moment to load.
    return new Promise(function (resolve) { setTimeout(resolve, 800); }).then(function () {
      if (window.__moduleResult === 'modules-ok') add('ES modules load', 'PASS');
      else add('ES modules load', 'INFO', 'not loaded; the app build must avoid separate module files here');
    });
  }

  function checkFileWorker() {
    try {
      return workerSum(new Worker('worker.js')).then(
        function () { add('Web Worker (file)', 'PASS'); },
        function (err) { add('Web Worker (file)', 'INFO', err.message); }
      );
    } catch (err) {
      add('Web Worker (file)', 'INFO', err.name + ': ' + err.message);
      return Promise.resolve();
    }
  }

  function checkBlobWorker() {
    try {
      var code = 'self.onmessage=function(e){self.postMessage(e.data.a+e.data.b)}';
      var url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      return workerSum(new Worker(url)).then(
        function () { add('Web Worker (inlined)', 'PASS'); },
        function (err) { add('Web Worker (inlined)', 'FAIL', err.message); }
      );
    } catch (err) {
      add('Web Worker (inlined)', 'FAIL', err.name + ': ' + err.message);
      return Promise.resolve();
    }
  }

  function checkLocalStorage() {
    try {
      localStorage.setItem('rb-check', 'ok');
      var v = localStorage.getItem('rb-check');
      localStorage.removeItem('rb-check');
      add('Settings storage (localStorage)', v === 'ok' ? 'PASS' : 'FAIL');
    } catch (err) {
      add('Settings storage (localStorage)', 'FAIL', err.name + ': ' + err.message);
    }
  }

  function checkIndexedDB() {
    var size = 5 * 1024 * 1024; // 5 MB test record, similar to a few past papers
    return withTimeout(new Promise(function (resolve, reject) {
      if (!window.indexedDB) return reject(new Error('IndexedDB not available'));
      var req = indexedDB.open('rb-check', 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('s'); };
      req.onerror = function () { reject(req.error || new Error('open failed')); };
      req.onsuccess = function () {
        var db = req.result;
        var tx = db.transaction('s', 'readwrite');
        tx.objectStore('s').put(new Blob([new Uint8Array(size)]), 'k');
        tx.onerror = function () { reject(tx.error); };
        tx.oncomplete = function () {
          var get = db.transaction('s').objectStore('s').get('k');
          get.onsuccess = function () {
            var ok = get.result && get.result.size === size;
            db.close();
            indexedDB.deleteDatabase('rb-check');
            ok ? resolve() : reject(new Error('read back wrong size'));
          };
          get.onerror = function () { reject(get.error); };
        };
      };
    }), 5000).then(
      function () { add('Pack cache (IndexedDB, 5 MB)', 'PASS'); },
      function (err) { add('Pack cache (IndexedDB, 5 MB)', 'FAIL', String(err && err.message || err)); }
    );
  }

  function checkQuota() {
    if (!navigator.storage || !navigator.storage.estimate) {
      add('Storage space', 'INFO', 'cannot be measured here');
      return Promise.resolve();
    }
    return navigator.storage.estimate().then(function (e) {
      var mb = Math.round((e.quota || 0) / 1048576);
      add('Storage space', mb >= 500 ? 'PASS' : 'INFO', mb + ' MB available to this page');
    }, function (err) {
      add('Storage space', 'INFO', err.message);
    });
  }

  function checkNetworkBlocked() {
    // Expected outcome: the policy blocks this before any request is made.
    var before = cspViolations.length;
    return withTimeout(fetch('https://example.com/', { mode: 'no-cors', cache: 'no-store' }), 5000).then(
      function () { add('Outside connections blocked', 'FAIL', 'an external request was allowed'); },
      function () {
        return new Promise(function (r) { setTimeout(r, 200); }).then(function () {
          var blockedByPolicy = cspViolations.length > before;
          add('Outside connections blocked', 'PASS', blockedByPolicy ? 'blocked by the page\'s security policy' : 'blocked (by the network or browser)');
        });
      }
    );
  }

  // ---- Manual checks ----

  document.getElementById('picker').addEventListener('change', function (e) {
    var f = e.target.files[0];
    var out = document.getElementById('picker-result');
    if (!f) return;
    f.arrayBuffer().then(function (buf) {
      manual.picker = 'PASS (read ' + buf.byteLength + ' bytes)';
      out.textContent = 'Read "' + f.name + '" (' + buf.byteLength + ' bytes) on this device. Nothing was uploaded.';
      updateSummary();
    }, function (err) {
      manual.picker = 'FAIL (' + err.message + ')';
      out.textContent = 'Could not read the file: ' + err.message;
      updateSummary();
    });
  });

  document.getElementById('download').addEventListener('click', function () {
    var out = document.getElementById('download-result');
    try {
      var blob = new Blob([buildPdf('Download works')], { type: 'application/pdf' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'network-check.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
      manual.download = 'clicked; please say whether the file saved and opened';
      out.textContent = 'Download started. Check your Downloads folder.';
    } catch (err) {
      manual.download = 'FAIL (' + err.message + ')';
      out.textContent = 'Download failed: ' + err.message;
    }
    updateSummary();
  });

  document.getElementById('copy').addEventListener('click', function () {
    var ta = document.getElementById('summary');
    var out = document.getElementById('copy-result');
    ta.select();
    var done = function () { out.textContent = 'Copied.'; };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(ta.value).then(done, function () {
        document.execCommand('copy') ? done() : (out.textContent = 'Select the text and copy it by hand.');
      });
    } else {
      document.execCommand('copy') ? done() : (out.textContent = 'Select the text and copy it by hand.');
    }
  });

  // Minimal one-page A4 PDF with a line of text (byte offsets computed for the xref table).
  function buildPdf(text) {
    var content = 'BT /F1 24 Tf 72 760 Td (' + text + ') Tj ET';
    var objs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
      '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
    ];
    var pdf = '%PDF-1.4\n';
    var offsets = [];
    objs.forEach(function (o, i) {
      offsets.push(pdf.length);
      pdf += (i + 1) + ' 0 obj\n' + o + '\nendobj\n';
    });
    var xref = pdf.length;
    pdf += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n';
    offsets.forEach(function (off) { pdf += String(off).padStart(10, '0') + ' 00000 n \n'; });
    pdf += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    return pdf;
  }

  // ---- Run ----
  document.getElementById('noscript').className = 'hidden';
  checkScripts();
  checkLocalStorage();
  checkIndexedDB()
    .then(checkQuota)
    .then(checkFileWorker)
    .then(checkBlobWorker)
    .then(checkModules)
    .then(checkNetworkBlocked);
})();
