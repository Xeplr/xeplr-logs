// requestLogger in production: the "← METHOD url status ms" line for a
// finished request is ALWAYS on the console (a monitor counts requests from
// it), the "→" line on the way in and ordinary info lines are not. A real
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
      setTimeout(function() { child.kill(); resolve(out); }, 200);
    }, 20);
  });
}

test('production: one line per finished request, 2xx included; the way-in line and info lines stay quiet', async function() {
  var out = await run({ NODE_ENV: 'production' });
  assert.match(out, /\[INFO\] ← GET \/orders\/42\?token=x 200 \d+ms/, 'a 2xx request is on the console');
  assert.match(out, /← GET \/missing\/7 404 \d+ms/);
  assert.match(out, /\[ERROR\] ← GET \/boom 500 \d+ms/);
  assert.doesNotMatch(out, /→ GET/, 'the line on the way in is behind the level');
  assert.doesNotMatch(out, /an ordinary info line/, 'other info lines are behind the level');
});

test('development: everything, both lines of a request', async function() {
  var out = await run({ NODE_ENV: 'development' });
  assert.match(out, /→ GET \/orders\/42/);
  assert.match(out, /← GET \/orders\/42\?token=x 200 \d+ms/);
  assert.match(out, /an ordinary info line/);
});
