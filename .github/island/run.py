import json, os, subprocess, time, pathlib
D, O = os.environ['UDID'], os.environ['O']
def sh(*a, env=None, t=60):
    b=time.time()
    try: r = subprocess.run(a, capture_output=True, text=True, env={**os.environ, **(env or {})}, timeout=t)
    except subprocess.TimeoutExpired: print('timeout', a, flush=True); return
    print('$', ' '.join(a)[:150], r.returncode, round(time.time()-b,1), (r.stdout + r.stderr)[-300:], flush=True); return r
def ad(*a, t=90): return sh('agent-device', *a, '--platform', 'ios', '--udid', D, t=t)
def shot(name, pose): sh('xcrun', 'simctl', 'io', D, 'screenshot', '--display=' + ('1' if pose == 'closed' else '3'), '--mask=black', f'{O}/{name}.png')
def still(name, pose):
    import hashlib
    last = None
    for _ in range(5):
        shot(name, pose); now = hashlib.md5(open(f'{O}/{name}.png', 'rb').read()).hexdigest()
        if now == last: return
        last = now; time.sleep(.4)
def start(app, props):
    f = pathlib.Path(O, f'{app}.json'); f.write_text(json.dumps(props)); log = pathlib.Path(str(f) + '.log'); log.unlink(missing_ok=True)
    sh('xcrun', 'simctl', 'launch', '--terminate-running-process', D, f'xyz.scratch.{app}', env={'SIMCTL_CHILD_PROPS': str(f)})
    for _ in range(40):
        if log.exists(): break
        time.sleep(.25)
    print(log.read_text() if log.exists() else 'no log', flush=True)
def home(): sh('xcrun', 'simctl', 'launch', D, 'com.apple.Preferences'); time.sleep(1.5)
def leg(a, b, **k):
    now = time.time() * 1000
    return {**dict(arrives='16:27', arrivesAt=now + b * 60000, departs='14:40', departsAt=now + a * 60000, **{'from': 'Udine'}, glyph='tram.fill',
        goAt=now + (a - 15) * 60000, paces=dict(going='warning', waiting='healthy'), post=dict(label='Platform', value='3'), title='FR 9729', to='Venezia', coach='4', seat='12A'), **k}
T = dict(glyph='tram.fill', verb='Arrived')
red = dict(going='error', waiting='error')
def p(*legs, done=T, **k): return dict(done=done, legs=list(legs), phase='gate', **k)
after = lambda **k: leg(65, 138, title='RV 3921', post=dict(label='Platform', value='2'), to='Rimini', changes=True, **{'from': 'Venezia'}, **k)
S = {
 '01-waiting': lambda: p(leg(42, 90, post=dict(label='Platform', value='5'))),
 '02-go': lambda: p(leg(12, 90, post=dict(label='Platform', value='5'))),
 '03-unknown': lambda: p(leg(112, 190, post=dict(label='Platform'))),
 '04-late': lambda: p(leg(58, 190, late=14, departsWas='14:26', paces=red, post=dict(label='Platform', value='5'))),
 '05-late-go': lambda: p(leg(9, 190, late=114, departsWas='14:26', paces=red, post=dict(label='Platform', value='11', was='9'))),
 '06-aboard': lambda: p(leg(-30, 44, onward=dict(text='21 min', tone='healthy')), after()),
 '07-change': lambda: p(leg(21, 90, changes=True, post=dict(label='Platform', value='3'))),
 '08-gate': lambda: p(leg(188, 290, glyph='airplane', title='BA 553', to='London', post=dict(label='Gate', value='E38'), **{'from': 'Roma'})),
 '09-last': lambda: p(leg(-30, 104, alights=dict(label='Platform', value='2 Tronco'))),
 '10-arrived': lambda: p(leg(-90, -1, alights=dict(label='Platform', value='12'))),
 '11-missed': lambda: p(leg(21, 90, problem='Check connection', paces=red)),
 '12-moved-stale': lambda: p(leg(21, 90, post=dict(label='Platform', value='14', last=True))),
}
def shift(text):
    d = json.loads(text); by = time.time() * 1000 - d['now']; p = json.loads(d['props'])
    for l in p['legs']:
        for k in ('arrivesAt', 'departsAt', 'goAt'): l[k] = round(l[k] + by)
    p.pop('freshUntil', None); return p
DAY = {f.stem: (lambda f=f: shift(f.read_text())) for f in sorted(pathlib.Path('.github/island/day').glob('*.json'))}
pose = os.environ['POSE']
S['13-long-gate'] = lambda: p(leg(188, 290, late=14, paces=red, glyph='airplane', title='BA 553', to='London', post=dict(label='Gate', value='C10A'), **{'from': 'Roma'}))
S['14-tronco'] = lambda: p(leg(12, 90, post=dict(label='Platform', value='12 Tronco')))
def sheet(name, **env):
    sh('xcrun', 'simctl', 'launch', '--terminate-running-process', D, 'xyz.scratch.sheet', env={'SIMCTL_CHILD_' + k: v for k, v in env.items()}); time.sleep(3.5); shot(name, pose)
def cards(name, keys, **env):
    files = []
    for k in keys:
        f = pathlib.Path(O, f'card-{k}'); f.write_text(json.dumps({**S, **DAY}[k]())); files.append(str(f))
    sheet(name, CARDS=','.join(files), **env)
W = sorted(str(f.resolve()) for f in pathlib.Path('.github/island/widget').glob('*.json'))
for _ in range(6):
    ad('open', 'com.apple.Preferences', t=150); ad('fold', pose); time.sleep(2); shot('lit', pose)
    if os.path.exists(f'{O}/lit.png') and os.path.getsize(f'{O}/lit.png') > 150000: break
K = list(S); n = 3
for i in range(0, len(K), n): cards(f'{pose}-cards-{i // n}', K[i:i + n])
cards(f'{pose}-cards-big', K[3:6], BIG='1')
if pose == 'open':
    for i in range(0, len(W), 2): sheet(f'{pose}-widgets-{i // 2}', WIDGETS=','.join(W[i:i + 2]), LARGE='1')
else:
    sheet(f'{pose}-widgets-big', WIDGETS=','.join(W[:3]), BIG='1')
if True:
    start('island', S['01-waiting']()); home(); time.sleep(3)
    for name in ['06-aboard', '04-late', '08-gate']:
        start('island', S[name]()); home()
        ad('swipe', '200', '1', '200', '620'); time.sleep(2)
        if name == '06-aboard': ad('press', '280', '573'); time.sleep(1.5)
        shot(f'{pose}-lock-{name}', pose); ad('swipe', '200', '670', '200', '100'); time.sleep(1)
for name, make in {**S, **{'day-' + k: v for k, v in DAY.items()}}.items():
    start('island', make()); home(); time.sleep(1.5); still(f'{pose}-{name}', pose)
x, y = (os.environ.get('AT') or ('418 100' if pose == 'closed' else '903 62')).split()
for name in ['01-waiting', '04-late', '06-aboard', '07-change', '08-gate', '11-missed']:
    start('island', S[name]()); home(); time.sleep(1.5)
    ad('longpress', x, y, '1200', t=40); shot(f'{pose}-held-{name}', pose)
start('beside', S['06-aboard']())
for name in list(S):
    start('island', S[name]()); home(); time.sleep(1.5); still(f'{pose}-two-{name}', pose)
