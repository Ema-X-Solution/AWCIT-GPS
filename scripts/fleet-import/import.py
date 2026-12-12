import os,sys,csv,re,json,getpass,argparse,urllib.request as u,urllib.parse as p
class NoRedirect(u.HTTPRedirectHandler):
 def redirect_request(self,*args): return None
op=u.build_opener(NoRedirect)
args=argparse.ArgumentParser(description="Validate a fleet CSV, optionally creating new vehicle and device pairs.")
args.add_argument('url')
args.add_argument('file')
args.add_argument('--apply',action='store_true')
a=args.parse_args()
url=a.url.rstrip('/')
if not re.fullmatch(r'https://[a-zA-Z0-9.-]+(:[0-9]+)?|http://127\.0\.0\.1:4000',url):sys.exit('Use HTTPS origin only')
token=''
def api(path,data=None):
 req=u.Request(url+'/api/'+path,data=json.dumps(data).encode() if data else None,headers={'Content-Type':'application/json',**({'Authorization':'Bearer '+token} if token else {})})
 with op.open(req,timeout=30) as r:return json.load(r)
with open(a.file,encoding='utf-8-sig',newline='') as f:
 reader=csv.DictReader(f)
 if reader.fieldnames!=['name','plate','imei','model']:sys.exit('Unexpected headers')
 rows=list(reader)
if not rows:sys.exit('Empty file')
for i,row in enumerate(rows,2):
 if None in row or not all(v and v==v.strip() for v in row.values()) or not re.fullmatch('[0-9]{15}',row['imei']):sys.exit(f'Invalid row {i}')
for k in ['plate','imei']:
 if len({r[k].casefold() for r in rows})!=len(rows):sys.exit('Duplicate '+k)
email=os.getenv('FLEET_EMAIL') or input('Admin email: ')
password=os.getenv('FLEET_PASSWORD') or getpass.getpass()
token=api('auth/login',dict(email=email,password=password))['token']
vehicles=api('vehicles');devices=api('devices')
plan=[]
for i,row in enumerate(rows,2):
 v=[v for v in vehicles if (v.get('plate') or '').casefold()==row['plate'].casefold()]
 d=[d for d in devices if d['imei']==row['imei']]
 if v or d:
  if len(v)==len(d)==1 and v[0]['id']==d[0]['vehicleId'] and v[0]['name']==row['name'] and d[0]['model']==row['model']:continue
  sys.exit(f'Existing plate or IMEI conflict at row {i}. Review manually.')
 plan.append((i,row))
print('new',len(plan),'existing',len(rows)-len(plan),flush=True)
if not a.apply:sys.exit(0)
for i,r in plan:
 print('starting row',i,flush=True)
 v=api('vehicles',dict(name=r['name'],plate=r['plate']))
 d=api('devices',dict(imei=r['imei'],model=r['model'],vehicleId=v['id']))
 if d['vehicleId']!=v['id']:sys.exit('Mapping error')
print('created',len(plan))
