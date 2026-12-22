// requestLogger in production: the "← METHOD url status ms" line for a
// finished request is ALWAYS on the console (a monitor counts requests from
// it), and so is the "→" line on the way in, both carrying the request's
// number so the two pair up; ordinary info lines are not. A real
// HTTP server in a real child process, production as createApp sets it (isDev
// false from NODE_ENV); its stdout is
// what journald would keep.
var test = require('node:test');
var assert = require('node:assert');
var path = require('path');
var { spawn } = require('child_process');

var SERVER = [
  "var http = require('http');",
  "var logs = require(" + JSON.stringify(path.join(__dirname, '..')) + ");",
  "logs.configure({ appName: 'logtest', isDev: process.env.NODE_ENV !== 'production' }); // as @xeplr/base-apis createApp does",
  "var log = logs.createLogger();",
  "var mw = logs.requestLogger();",
  "var server = http.createServer(function(req, res) { mw(req, res, function() {",
  "  log.info('an ordinary info line');",
  "  if (req.url === '/events') { res.setHeader('Content-Type', 'text/event-stream'); res.flushHeaders(); res.write('data: hi\\n\\n'); setTimeout(function() { res.end(); }, 50); return; }",
  "  res.statusCode = req.url.indexOf('/missing') === 0 ? 404 : req.url === '/boom' ? 500 : 200; res.end('ok');",
  "}); });",
  "server.listen(0, '127.0.0.1', function() { console.log('PORT ' + server.address().port); });"
].join('\n');

function run(env) {
  return new Promise(function(resolve, reject) {
    var child = spawn(process.execPath, ['-e', SERVER], { env: Object.assign({}, process.env, env), stdio: ['ignore', 'pipe', 'pipe'] });
    var out = '';
    child.stdout.on('data', function(c) { out += c; });
    child.stderr.on('data', function(c) { out += c; });
    child.on('error', reject);
    var wait = setInterval(async function() {
      var m = /PORT (\d+)/.exec(out);
      if (!m) return;
      clearInterval(wait);
      var base = 'http://127.0.0.1:' + m[1];
      await fetch(base + '/orders/42?token=x');
      await fetch(base + '/missing/7');
      await fetch(base + '/boom');
      await (await fetch(base + '/events')).text();
      setTimeout(function() { child.kill(); resolve(out); }, 200);
    }, 20);
  });
}

test('production: both lines of every request, numbered so they pair; info lines stay quiet', async function() {
  var out = await run({ NODE_ENV: 'production' });
  assert.match(out, /\[INFO\] ← GET \/orders\/42\?token=x 200 \d+ms #\d+/, 'a 2xx request is on the console');
  assert.match(out, /← GET \/missing\/7 404 \d+ms #\d+/);
  assert.match(out, /\[ERROR\] ← GET \/boom 500 \d+ms #\d+/);
  // Each way-in line carries the number its finished line carries.
  [['\\/orders\\/42\\?token=x', '200'], ['\\/missing\\/7', '404'], ['\\/boom', '500']].forEach(function(r) {
    var into = new RegExp('→ GET ' + r[0] + ' #(\\d+)').exec(out);
    assert.ok(into, 'the way-in line is on the console: ' + r[0]);
    assert.match(out, new RegExp('← GET ' + r[0] + ' ' + r[1] + ' \\d+ms #' + into[1] + '\\b'), 'the same number on its finished line');
  });
  var numbers = (out.match(/→ GET \S+ #(\d+)/g) || []).map(function(l) { return l.split('#')[1]; });
  assert.strictEqual(new Set(numbers).size, 4, 'each request its own number');
  assert.doesNotMatch(out, /an ordinary info line/, 'other info lines are behind the level');
  // A stream says so once, with its request's number; an ordinary request never does.
  var ev = /→ GET \/events #(\d+)/.exec(out);
  assert.ok(ev, 'the stream came in');
  assert.strictEqual((out.match(/⇢ GET \/events #\d+ stream/g) || []).length, 1, 'said once, however much it sends');
  assert.match(out, new RegExp('⇢ GET /events #' + ev[1] + ' stream'), 'with its own number');
  assert.doesNotMatch(out, /⇢ GET \/(orders|missing|boom)/, 'an ordinary request is no stream');
});

test('development: everything, both lines of a request', async function() {
  var out = await run({ NODE_ENV: 'development' });
  assert.match(out, /→ GET \/orders\/42/);
  assert.match(out, /← GET \/orders\/42\?token=x 200 \d+ms/);
  assert.match(out, /an ordinary info line/);
});
