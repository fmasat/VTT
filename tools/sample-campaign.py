"""Genera samples/campana-prueba.vtt-campaign.json contra un servidor local.
Uso: VTT_DB=/tmp/x.sqlite PORT=3124 npx tsx apps/server/src/main.ts  y luego  python3 tools/sample-campaign.py
(`python3 tools/sample-campaign.py validate` solo valida los dos PJ). Escribe el archivo exportado en /tmp/seedc/bundle.json."""
import os
import json, urllib.request, http.cookiejar, sys
B='http://127.0.0.1:3124'
def client(user):
    cj=http.cookiejar.CookieJar(); op=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    def call(method, path, body=None, raw=False):
        req=urllib.request.Request(B+path, data=json.dumps(body).encode() if body is not None else None, method=method, headers={'content-type':'application/json'} if body is not None else {})
        try:
            with op.open(req) as r: t=r.read(); return t if raw else (json.loads(t) if t else None)
        except urllib.error.HTTPError as e:
            t=e.read()
            if e.code==409 and path.endswith('register'): return call('POST','/api/auth/login',body)
            raise Exception(f'{e.code} {path} {t[:400]}')
    call('POST','/api/auth/register',{'username':user,'password':'password123'})
    return call
gm=client('gm_prueba')
oda={'name':'Taro Oda','callsign':'Oda','licenseLevel':0,'background':'pbg_colonist',
 'skills':[{'id':i,'rank':1} for i in ['sk_read_a_situation','sk_spot','sk_take_someone_out','sk_survive']],
 'talents':[{'id':i,'rank':1} for i in ['t_crack_shot','t_infiltrator','t_leader']],
 'mechSkills':{'hull':1,'agi':1,'sys':0,'eng':0},
 'mechs':[{'id':'raijin','name':'Raijin','frameId':'mf_standard_pattern_i_everest','weapons':[{'mount':'m0','slot':0,'id':'mw_assault_rifle'},{'mount':'m1','slot':0,'id':'mw_tactical_knife'},{'mount':'m1','slot':1,'id':'mw_pistol'},{'mount':'m2','slot':0,'id':'mw_anti_materiel_rifle'}],
   'systems':['ms_pattern_b_hex_charges','ms_rapid_burst_jump_jet_system','ms_type_3_projected_shield']}]}
mar={'name':'Inés Marlowe','callsign':'Bastión','licenseLevel':2,'background':'pbg_soldier',
 'skills':[{'id':'sk_act_unseen_or_unheard','rank':1},{'id':'sk_word_on_the_street','rank':1},{'id':'sk_threaten','rank':1},{'id':'sk_survive','rank':2},{'id':'sk_pull_rank','rank':1}],
 'talents':[{'id':'t_bonded','rank':1},{'id':'t_juggernaut','rank':2},{'id':'t_walking_armory','rank':1},{'id':'t_skirmisher','rank':1}],
 'mechSkills':{'hull':2,'agi':0,'sys':1,'eng':1},'licenses':[{'id':'mf_drake','rank':2}],
 'mechs':[{'id':'muralla','name':'Muralla','frameId':'mf_drake','weapons':[{'mount':'m0','slot':0,'id':'mw_assault_cannon'},{'mount':'m1','slot':0,'id':'mw_concussion_missiles'},{'mount':'m2','slot':0,'id':'mw_heavy_machine_gun'}],
   'systems':['ms_aegis_shield_generator','ms_argonaut_shield','ms_pattern_a_smoke_charges']}]}
if sys.argv[1:]==['validate']:
    for p in (oda,mar):
        v=gm('POST','/api/lancer/pc/validate',p)
        print(p['callsign'],v['valid'],[ (i['level'],i['message']) for i in v['issues'] if i['level']!='warning'])
    sys.exit()
c=gm('POST','/api/campaigns',{'name':'Prueba: Operación Yunque','rulesetId':'lancer'})
ids=[]
for p in (oda,mar):
    r=gm('POST','/api/pilots',p); gm('POST',f"/api/campaigns/{c['id']}/assign-pilot",{'pilotId':r['id']}); ids.append(r['id'])
U=lambda cls,name,tier=1,tpl=[],**k: {'classId':cls,'name':name,'tier':tier,'templateIds':tpl,'optionalFeatureIds':[],**k}
enc=gm('POST',f"/api/encounters?campaign={c['id']}",{'name':'Yunque: defensa del relé','licenseLevel':1,'playerCount':2,'units':[
  U('npcc_assault','Assault'), U('npcc_berserker','Berserker',tpl=['npct_veteran']), U('npcc_sniper','Sniper'), U('npcc_bastion','Bastion'), U('npcc_hornet','Hornet'),
  U('npcc_assault','Grunt A',tpl=['npct_grunt'],reinforcement=True), U('npcc_assault','Grunt B',tpl=['npct_grunt'],reinforcement=True), U('npcc_goliath','Goliath',reinforcement=True),
  U('npcc_support','Vance (aliada)',side='ally'), U('npcc_sentinel','Centinela (aliado)',side='ally')]})
m=gm('POST',f"/api/campaigns/{c['id']}/maps",{'name':'Relé Yunque'})
full=gm('GET',f"/api/maps/{m['id']}")['map']; d=full['data']
d['grid']['cols']=22; d['grid']['rows']=16; d['encounterId']=enc['id']
cells=lambda pts:[f'{a},{b}' for a,b in pts]
rng=lambda c0,c1,r0,r1:[(a,b) for a in range(c0,c1+1) for b in range(r0,r1+1)]
d['zones']=[
 {'id':'adz','type':'adz','label':'ADZ','color':'#3182ce','gmOnly':False,'cells':cells(rng(1,4,5,10))},
 {'id':'edz','type':'edz','label':'EDZ','color':'#c53030','gmOnly':False,'cells':cells(rng(17,20,4,11))},
 {'id':'iz','type':'iz','label':'Refuerzos','color':'#805ad5','gmOnly':True,'cells':cells(rng(18,21,0,2))},
 {'id':'cz','type':'cz','label':'Relé','color':'#d69e2e','gmOnly':False,'cells':cells(rng(10,12,7,9))}]
t={}
for k in cells(rng(7,8,2,4)): t[k]={'marks':[],'structure':3}          # edificio alto
for k in cells(rng(13,14,11,13)): t[k]={'marks':[],'structure':1}      # muro bajo
for k in cells([(6,8),(6,9),(15,6),(15,7),(9,12)]): t[k]={'marks':['soft_cover']}
for k in cells([(11,5),(12,11)]): t[k]={'marks':['hard_cover']}
for k in cells(rng(9,10,13,15)): t[k]={'marks':['difficult']}
for k in cells([(14,8),(14,9)]): t[k]={'marks':['dangerous']}
for k in cells([(5,13),(5,14),(6,14)]): t[k]={'marks':['obstruction']}
for k in cells(rng(16,17,13,15)): t[k]={'marks':[],'elevation':2}     # loma
t['11,8']={'marks':['objective']} if False else t.get('11,8',{'marks':[]})
d['terrain']=t
d['notes']=[{'id':'n1','cell':'11,8','text':'Relé: hay que mantenerlo 4 rondas','gmOnly':False}]
gm('PUT',f"/api/maps/{m['id']}",{'version':full['version'],'data':d,'visibleToPlayers':True})
cb=gm('POST',f"/api/campaigns/{c['id']}/combats",{'name':'Yunque (listo para empezar)','encounterId':enc['id'],'mapId':m['id'],'pilotIds':ids,'autoPlace':True})
print('combat',cb['warnings'])
os.makedirs('/tmp/seedc',exist_ok=True); open('/tmp/seedc/bundle.json','wb').write(gm('GET',f"/api/campaigns/{c['id']}/export",raw=True))
print('ok', c['id'])
