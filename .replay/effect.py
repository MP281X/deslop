# Effect as it was before the commit in argv[1], which moved it to 4.2.2.
import re,subprocess,sys
old=subprocess.check_output(['git','show',sys.argv[1]+'^:pnpm-lock.yaml'],text=True); s=open('pnpm-lock.yaml').read()
n=0
for name in ['effect','@effect/ai-anthropic','@effect/platform-node','@effect/platform-node-shared','@effect/sql-sqlite-node','@effect/ui-native','@effect/vitest']:
    get=lambda t,v: re.search(r"  '?"+re.escape(name+'@'+v)+r"'?:\n    resolution: \{integrity: (\S+?)[,}]",t)
    a,b=get(s,'4.2.2'),get(old,'4.2.1')
    if a and b: s=s.replace(a[1],b[1]); n+=1
s=re.sub(r"(?<![\w-])((?:@effect/(?:ai-anthropic|platform-node|platform-node-shared|sql-sqlite-node|ui-native|vitest)|effect)(?:@|'?: |'?:\n        specifier: \S+\n        version: ))4\.2\.2",r"\g<1>4.2.1",s)
open('pnpm-lock.yaml','w').write(s); print('effect packages moved back:',n)
