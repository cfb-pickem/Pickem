import json,os,sys,urllib.request as U,time
from concurrent.futures import ThreadPoolExecutor
D=r'C:\d3folk';B='https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/master/'
t=json.load(open(D+r'\tree.json'));P=[x['path'] for x in t['tree'] if x['type']=='blob']
A='Male_Adult_02 Male_Adult_03 Male_Adult_04 Male_Adult_05 Male_Adult_07 Male_Adult_08 Male_Adult_10 Male_Adult_12 Male_Adult_13 Male_Adult_17 Male_Adult_18 Business_Male_03 Delivery_Male_01 Wood_Male_01 Female_Adult_04 Female_Adult_05 Female_Adult_07 Female_Adult_09 Female_Adult_14 Female_Adult_15 Business_Female_02 Security_Female_01 Construction_Male_08'.split()
NEAR='Male_Adult_03 Wood_Male_01 Construction_Male_08 Male_Adult_05 Business_Female_02'.split()
N='m_cheer_01 m_cheer_02 m_cheer_03 m_cheer_04 m_claphands_01 m_claphands_02 m_idle_neutral_01 m_idle_neutral_03 m_idle_neutral_05 m_idle_breathe_01 m_idle_look_around_01 m_sit_chair_breathe_01 m_sit_chair_idle_neutral_01 m_sit_chair_idle_relaxed_01 m_sit_chair_gestic_thoughtful m_cell_phone_textmessage m_crouch_idle f_cheer_01 f_cheer_02 f_cheer_03 f_cheer_05 f_claphands_01 f_claphands_02 f_idle_neutral_01 f_idle_neutral_03 f_idle_neutral_05 f_sit_chair_breathe_01 f_sit_chair_idle_neutral_01 f_sit_chair_idle_relaxed_01 f_cell_phone_textmessage'.split()
J=[]
for a in A:
    for p in P:
        if f'/{a}/' in p and '_facial' not in p and ('/Export/' in p or p.endswith(('_color.tga',)) or a in NEAR and p.endswith('_normal.tga')): J.append((p,os.path.join(D,'av',a,p.split('/')[-1])))
for n in N:
    q=[p for p in P if p.endswith('/'+n+'.max.fbx')]; q=[p for p in q if '_static' in p] or q
    if q: J.append((q[0],os.path.join(D,'an',n+'.fbx')))
    else: print('no',n)
def f(j):
    if os.path.exists(j[1]): return 0
    os.makedirs(os.path.dirname(j[1]),exist_ok=True);b=U.urlopen(B+__import__("urllib.parse",fromlist=["quote"]).quote(j[0]),timeout=120).read();open(j[1]+'.p','wb').write(b);os.replace(j[1]+'.p',j[1]);return len(b)
t0=time.time()
with ThreadPoolExecutor(16) as e: s=sum(e.map(f,J))
print(len(J),'files',s/1e6,'MB',time.time()-t0,'s')
