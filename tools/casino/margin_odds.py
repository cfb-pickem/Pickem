# tools/casino/margin_odds.py: Margin Call's odds. Exact hit/stand-only odds, infinite deck, S17, dealer peeks a natural, push = deal again; plus a 6-deck Monte Carlo of the same policy.
from functools import lru_cache
import random,sys,multiprocessing as mp
P={**{v:1/13 for v in range(2,10)},10:4/13,11:1/13}
def add(t,s,c):
    t+=c; s=s+(c==11)
    while t>21 and s: t-=10; s-=1
    return t,s
@lru_cache(None)
def dl(t,s):
    if t>=17: return {min(t,22):1.0}
    o={}
    for c,p in P.items():
        for k,q in dl(*add(t,s,c)).items(): o[k]=o.get(k,0)+p*q
    return o
@lru_cache(None)
def dealer(up):  # no natural (peeked)
    o={};z=0
    for c,p in P.items():
        if (up==11 and c==10) or (up==10 and c==11): continue
        z+=p
        for k,q in dl(*add(*add(0,0,up),c)).items(): o[k]=o.get(k,0)+p*q
    return {k:v/z for k,v in o.items()}
def natp(up): return P[10] if up==11 else P[11] if up==10 else 0
def st(t,up):
    d=dealer(up); w=sum(p for k,p in d.items() if k>21 or k<t); pu=d.get(t,0); return w,1-w-pu
def solve(v): # v = value of a push (win prob if redealt); maximise P(win)
    @lru_cache(None)
    def best(t,s,up):
        w,l=st(t,up); e=w+(1-w-l)*v
        if t>=21: return e,w,l,'S'
        hw=hl=0
        for c,p in P.items():
            nt,ns=add(t,s,c)
            if nt>21: hl+=p
            else:
                b=best(nt,ns,up); hw+=p*b[1]; hl+=p*b[2]
        h=hw+(1-hw-hl)*v
        return (h,hw,hl,'H') if h>e else (e,w,l,'S')
    W=L=0
    for a,pa in P.items():
        for b,pb in P.items():
            for u,pu in P.items():
                p=pa*pb*pu; n=natp(u); t,s=add(*add(0,0,a),b); nat={a,b}=={10,11}
                if nat: W+=p*(1-n); continue
                L+=p*n; x=best(t,s,u); W+=p*(1-n)*x[1]; L+=p*(1-n)*x[2]
    return W,L,best
v=.47
for _ in range(30): W,L,best=solve(v); v=W/(W+L)
print('win %.4f lose %.4f push %.4f | win counting redeals %.4f'%(W,L,1-W-L,v))
val=lambda c:11 if c%13==0 else min(10,c%13+1)
def run(a):
    seed,n=a; r=random.Random(seed); w=l=pu=0; mim=0
    for _ in range(n):
        while True:
            d=r.sample(range(312),24); d=[val(x%52) for x in d]; i=4
            t,s=add(*add(0,0,d[0]),d[2]); up=d[1]; D=add(*add(0,0,up),d[3]); pn=t==21; dn=D[0]==21
            if pn and dn: pu+=1; continue
            if dn: l+=1; break
            if pn: w+=1; break
            while t<21 and best(t,s,up)[3]=='H': t,s=add(t,s,d[i]); i+=1
            if t>21: l+=1; break
            while D[0]<17: D=add(*D,d[i]); i+=1
            if D[0]>21 or D[0]<t: w+=1; break
            if D[0]==t: pu+=1; continue
            l+=1; break
    return w,l,pu
if __name__=='__main__':
    with mp.get_context('fork').Pool(3) as p: R=p.map(run,[(i,200000) for i in range(3)])
    w,l,pu=map(sum,zip(*R)); print('6-deck sim: win %.4f of %d, pushes/deal %.4f'%(w/(w+l),w+l,pu/(w+l+pu)))
