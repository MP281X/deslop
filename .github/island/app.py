import os, subprocess, time, threading
D, O, B = os.environ['UDID'], os.environ['O'], os.environ['BUNDLE']
def sh(*a, t=60):
    b=time.time()
    try: r = subprocess.run(a, capture_output=True, text=True, timeout=t)
    except subprocess.TimeoutExpired: print('timeout', a, flush=True); return
    print('$', ' '.join(a)[:150], r.returncode, round(time.time()-b,1), (r.stdout + r.stderr)[-500:], flush=True); return r
def shot(name):
    for d, n in (('1', 'fold'), ('3', 'open')): sh('xcrun', 'simctl', 'io', D, 'screenshot', '--display=' + d, '--mask=black', f'{O}/{name}-{n}.png')
def ad(*a, t=60): return sh('agent-device', *a, '--platform', 'ios', '--udid', D, t=t)
srv = None
def serve(name):
    global srv
    if srv: srv.terminate(); srv.wait()
    sh('node', '../.github/island/seed.mjs', name)
    srv = subprocess.Popen(['node', 'apps/trips/dist/server.js'], stdout=open(f'{O}/server.log', 'a'), stderr=subprocess.STDOUT)
    time.sleep(2)
serve('aboard')
sh('xcrun', 'simctl', 'launch', D, B); time.sleep(45); shot('00-first'); ad('snapshot')
sh('xcrun', 'simctl', 'terminate', D, B); sh('xcrun', 'simctl', 'launch', D, B); time.sleep(20); shot('01-second')
for pose in os.environ['POSES'].split(','):
    for _ in range(6):
        ad('open', B, t=150); ad('fold', pose); time.sleep(3); shot('lit')
        n = f"{O}/lit-{'fold' if pose == 'closed' else 'open'}.png"
        if os.path.exists(n) and os.path.getsize(n) > 150000: break
    for s in ['aboard', 'waiting', 'go', 'late', 'change', 'tight', 'missed', 'last', 'flight', 'before', 'stale', 'cancelled', 'empty', 'overdue', 'tronco']:
        serve(s); sh('xcrun', 'simctl', 'launch', '--terminate-running-process', D, B); time.sleep(9); shot(f'{pose}-{s}')
