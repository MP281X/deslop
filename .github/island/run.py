import json, os, subprocess, time, pathlib
D, O = os.environ['UDID'], os.environ['O']
def sh(*a, env=None, t=60):
    r = subprocess.run(a, capture_output=True, text=True, env={**os.environ, **(env or {})}, timeout=t)
    print('$', ' '.join(a)[:120], r.returncode, (r.stdout + r.stderr)[-400:], flush=True); return r
def ad(*a, t=90):
    try: return sh('agent-device', *a, '--platform', 'ios', '--udid', D, t=t)
    except subprocess.TimeoutExpired: print('timeout', a, flush=True)
def shot(name): sh('xcrun', 'simctl', 'io', D, 'screenshot', '--mask=black', f'{O}/{name}.png')
def start(app, props):
    f = pathlib.Path(O, f'{app}.json'); f.write_text(json.dumps(props))
    sh('xcrun', 'simctl', 'launch', '--terminate-running-process', D, f'xyz.scratch.{app}', env={'SIMCTL_CHILD_PROPS': str(f)})
    time.sleep(2); print(pathlib.Path(str(f) + '.log').read_text() if pathlib.Path(str(f) + '.log').exists() else 'no log', flush=True)
def home(): sh('xcrun', 'simctl', 'launch', D, 'com.apple.Preferences'); time.sleep(2)
now = time.time() * 1000
def leg(a, b, **k):
    return {**dict(arrives='16:27', arrivesAt=now + b * 60000, departs='14:40', departsAt=now + a * 60000, **{'from': 'Udine'}, glyph='tram.fill',
        goAt=now + (a - 15) * 60000, paces=dict(going='warning', waiting='healthy'), post=dict(label='Platform', value='3'), title='FR 9729', to='Venezia'), **k}
p = dict(done=dict(glyph='tram.fill', verb='Arrived'), legs=[leg(21, 128), leg(150, 220, title='RV 3921')], phase='gate')
start('island', p); home(); shot('a-first')
ad('open', 'com.apple.Preferences')
for pose in ['closed', 'open']:
    ad('fold', pose); time.sleep(2); shot(f'b-{pose}')
    start('beside', p); home(); shot(f'c-{pose}-two')
    sh('xcrun', 'simctl', 'terminate', D, 'xyz.scratch.beside')
ad('snapshot', '-i')
sh('xcrun', 'simctl', 'io', D, 'enumerate')
