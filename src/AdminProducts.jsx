import React,{useEffect,useMemo,useState} from 'react'
import {ArrowLeft,Package,LoaderCircle,Search,RefreshCw,Save,X,Download,Upload} from 'lucide-react'
import {supabase} from './lib/supabase'

const PAGE=500
async function loadAll(query){const rows=[];let from=0;while(true){const {data,error}=await query.range(from,from+PAGE-1);if(error)throw error;rows.push(...(data||[]));if(!data||data.length<PAGE)break;from+=PAGE}return rows}

export default function AdminProducts({onBack}){
 const [rows,setRows]=useState([]),[companies,setCompanies]=useState([]),[divisions,setDivisions]=useState([]),[brands,setBrands]=useState([])
 const [query,setQuery]=useState(''),[status,setStatus]=useState('active'),[loading,setLoading]=useState(true),[error,setError]=useState('')
 const [selected,setSelected]=useState(null),[form,setForm]=useState({}),[busy,setBusy]=useState(false),[importing,setImporting]=useState(false),[importReport,setImportReport]=useState('')
 async function load(){setLoading(true);setError('');try{
  const [p,c,d,b]=await Promise.all([
   loadAll(supabase.from('products').select('id,product_name,company_id,division_id,category_id,brand_id,generic_name,strength,dosage_form,pack_size,normalized_product_name,status').order('product_name')),
   loadAll(supabase.from('companies').select('id,company_name,parent_company_id').order('company_name')),
   loadAll(supabase.from('divisions').select('id,company_id,division_name').order('division_name')),
   loadAll(supabase.from('brands').select('id,company_id,division_id,brand_name').order('brand_name'))
  ]);setRows(p);setCompanies(c);setDivisions(d);setBrands(b)
 }catch(e){setError(e.message||'Could not load products.')}setLoading(false)}
 useEffect(()=>{load()},[])
 const cm=new Map(companies.map(x=>[x.id,x.company_name])),dm=new Map(divisions.map(x=>[x.id,x.division_name])),bm=new Map(brands.map(x=>[x.id,x.brand_name]))
 const filtered=useMemo(()=>rows.filter(x=>(status==='all'||x.status===status)&&(!query.trim()||[x.product_name,cm.get(x.company_id),x.generic_name,x.strength].filter(Boolean).some(v=>String(v).toLowerCase().includes(query.toLowerCase())))),[rows,query,status,companies])
 function parseCsv(text){
  const out=[];let row=[],cell='',quoted=false
  for(let i=0;i<text.length;i++){const ch=text[i],next=text[i+1]
   if(ch==='"'&&quoted&&next==='"'){cell+='"';i++}
   else if(ch==='"')quoted=!quoted
   else if(ch===','&&!quoted){row.push(cell);cell=''}
   else if((ch==='\n'||ch==='\r')&&!quoted){if(ch==='\r'&&next==='\n')i++;row.push(cell);if(row.some(v=>v.trim()))out.push(row);row=[];cell=''}
   else cell+=ch
  }
  if(cell.length||row.length){row.push(cell);out.push(row)}
  return out
 }
 const normalizeCompanyName=value=>String(value||'').toLowerCase().replace(/\\b(limited|ltd|private|pvt|company|co|incorporated|inc|llp)\\b/g,'').replace(/[^a-z0-9]/g,'')
 const normalizeProductName=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]+/g,'')
 async function importCsv(event){
  const file=event.target.files?.[0];event.target.value='';if(!file)return
  setImporting(true);setImportReport('Reading CSV…');setError('')
  try{
   const text=await file.text(),matrix=parseCsv(text.replace(/^\\uFEFF/,''))
   if(!matrix.length)throw new Error('The CSV is empty.')
   const headers=matrix[0].map(x=>x.trim().toLowerCase())
   const idx=name=>headers.indexOf(name.toLowerCase())
   const productIdx=idx('Product Name'),companyIdx=idx('Company Name')
   if(productIdx<0||companyIdx<0)throw new Error('Required columns Product Name and Company Name were not found.')
   const companyBuckets=new Map()
   companies.forEach(c=>{const key=normalizeCompanyName(c.company_name);if(!companyBuckets.has(key))companyBuckets.set(key,[]);companyBuckets.get(key).push(c)})
   const known=new Set(rows.map(p=>p.company_id+'|'+normalizeProductName(p.product_name)))
   const staged=new Set(),pending=[];let missingCompany=0,ambiguousCompany=0,emptyProduct=0,duplicateFile=0,alreadyPresent=0
   for(const line of matrix.slice(1)){
    const productName=(line[productIdx]||'').trim(),companyName=(line[companyIdx]||'').trim()
    if(!productName||!companyName){emptyProduct++;continue}
    const matches=companyBuckets.get(normalizeCompanyName(companyName))||[]
    if(matches.length===0){missingCompany++;continue}
    if(matches.length>1){ambiguousCompany++;continue}
    const company=matches[0],key=company.id+'|'+normalizeProductName(productName)
    if(known.has(key)){alreadyPresent++;continue}
    if(staged.has(key)){duplicateFile++;continue}
    staged.add(key)
    pending.push({product_name:productName,normalized_product_name:normalizeProductName(productName),company_id:company.id,status:'active'})
   }
   let inserted=0
   for(let i=0;i<pending.length;i+=250){
    const batch=pending.slice(i,i+250)
    const result=await supabase.from('products').insert(batch).select('id,product_name,company_id,division_id,category_id,brand_id,generic_name,strength,dosage_form,pack_size,normalized_product_name,status')
    if(result.error)throw new Error('Stopped after '+inserted+' inserts: '+result.error.message)
    inserted+=result.data?.length||batch.length
    setImportReport('Imported '+inserted.toLocaleString()+' / '+pending.length.toLocaleString()+' products…')
   }
   await load()
   setImportReport('Import complete. Added '+inserted.toLocaleString()+'. Already in database: '+alreadyPresent.toLocaleString()+'. Duplicate rows in file: '+duplicateFile.toLocaleString()+'. Company not matched: '+missingCompany.toLocaleString()+'. Ambiguous company match: '+ambiguousCompany.toLocaleString()+'. Missing product/company: '+emptyProduct.toLocaleString()+'.')
  }catch(e){setImportReport('Import stopped: '+(e.message||'Unknown error'))}
  setImporting(false)
 }
 function downloadCsv(){
  const companyById=new Map(companies.map(x=>[x.id,x]))
  const headers=['Product Name','Brand','Division','Company Name','Parent Company','Composition']
  const csvCell=value=>'"'+String(value??'').replace(/"/g,'""')+'"'
  const lines=[headers.map(csvCell).join(',')]
  filtered.forEach(product=>{
   const company=companyById.get(product.company_id)
   const parent=company?.parent_company_id?companyById.get(company.parent_company_id):null
   lines.push([product.product_name,bm.get(product.brand_id)||'',dm.get(product.division_id)||'',company?.company_name||'',parent?.company_name||'',''].map(csvCell).join(','))
  })
  const blob=new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8;'})
  const url=URL.createObjectURL(blob)
  const link=document.createElement('a')
  link.href=url
  link.download='kutchpharmaconnect-products-'+new Date().toISOString().slice(0,10)+'.csv'
  document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url)
 }
 function edit(x){setSelected(x);setForm({...x})}
 async function save(e){e.preventDefault();if(!selected)return;setBusy(true);setError('')
  const name=form.product_name.trim()
  const r=await supabase.from('products').update({product_name:name,normalized_product_name:name.toLowerCase().replace(/[^a-z0-9]+/g,''),company_id:form.company_id,division_id:form.division_id||null,generic_name:form.generic_name?.trim()||null,strength:form.strength?.trim()||null,dosage_form:form.dosage_form?.trim()||null,pack_size:form.pack_size?.trim()||null,status:form.status||'active'}).eq('id',selected.id).select('id,product_name,company_id,division_id,category_id,brand_id,generic_name,strength,dosage_form,pack_size,normalized_product_name,status').single()
  if(r.error)setError(r.error.message);else{setRows(prev=>prev.map(x=>x.id===r.data.id?r.data:x));setSelected(null)}setBusy(false)
 }
 return <div className="admin-page">
  <div className="admin-head"><div><button className="admin-back" onClick={onBack}><ArrowLeft size={15}/> Dashboard</button><p className="section-kicker">PRODUCT DIRECTORY</p><h1>Products</h1><p>Search and maintain the product catalogue linked to companies and divisions.</p></div><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button className="admin-refresh" onClick={downloadCsv} disabled={loading||filtered.length===0}><Download size={15}/> Download CSV</button><label className="admin-refresh" style={{display:'inline-flex',alignItems:'center',gap:7,cursor:importing?'wait':'pointer',opacity:importing ? 0.55 : 1}}><Upload size={15}/> {importing?'Importing…':'Import CSV'}<input type="file" accept=".csv,text/csv" onChange={importCsv} disabled={importing} style={{display:'none'}}/></label><button className="admin-refresh" onClick={load} disabled={loading||importing}><RefreshCw className={loading?'spin':''} size={15}/> Refresh</button></div></div>
  {error&&<div className="admin-error">{error}</div>}
  <div className="admin-toolbar"><div className="admin-search"><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search product, company, generic name..."/></div><div className="admin-filters">{['active','inactive','all'].map(x=><button key={x} className={status===x?'selected':''} onClick={()=>setStatus(x)}>{x==='all'?'All':x==='active'?'Active':'Inactive'}</button>)}</div></div>
  <div className="admin-list-head"><strong>{filtered.length.toLocaleString()}</strong> products shown <span style={{marginLeft:10,color:'var(--muted,#64748b)'}}>· {rows.filter(x=>x.status==='active').length.toLocaleString()} active total</span></div><p className="admin-help" style={{marginTop:-8}}>CSV follows the selected status and search filters. Composition is currently blank because the KPC product database does not have a composition field yet.</p>{importReport&&<div className="admin-help" style={{marginTop:8,whiteSpace:'pre-wrap'}}>{importReport}</div>}<p className="admin-help">CSV import adds only products whose company matches one unique existing KPC company. Existing products and ambiguous or unmatched companies are skipped; no company, brand or division records are auto-created. The current database has no Composition column.</p>
  {loading?<div className="admin-state"><LoaderCircle className="spin" size={20}/> Loading products…</div>:filtered.length?<div className="admin-company-list">{filtered.map(x=><button className="admin-company-card" key={x.id} onClick={()=>edit(x)}><span className="admin-company-icon"><Package size={18}/></span><span className="admin-company-copy"><strong>{x.product_name}</strong><span>{cm.get(x.company_id)||'Company not linked'}{x.division_id&&dm.get(x.division_id)?' • '+dm.get(x.division_id):''}</span><small>{[x.generic_name,x.strength,x.dosage_form,x.pack_size].filter(Boolean).join(' • ')||x.status}</small></span><span className={`admin-company-status ${x.status}`}>{x.status}</span></button>)}</div>:<div className="result-state">No products match the current filters.</div>}
  {selected&&<div className="report-overlay" onMouseDown={e=>e.target===e.currentTarget&&!busy&&setSelected(null)}><div className="report-modal admin-edit-modal"><button className="report-close" onClick={()=>!busy&&setSelected(null)}><X size={18}/></button><p className="section-kicker">PRODUCT RECORD</p><h2>Edit Product</h2><form onSubmit={save}>
   <label>Product name<input required value={form.product_name||''} onChange={e=>setForm({...form,product_name:e.target.value})}/></label>
   <label>Company<select required value={form.company_id||''} onChange={e=>setForm({...form,company_id:e.target.value,division_id:null})}>{companies.map(x=><option key={x.id} value={x.id}>{x.company_name}</option>)}</select></label>
   <label>Division <span className="optional-label">optional</span><select value={form.division_id||''} onChange={e=>setForm({...form,division_id:e.target.value||null})}><option value="">Directly under company</option>{divisions.filter(x=>x.company_id===form.company_id).map(x=><option key={x.id} value={x.id}>{x.division_name}</option>)}</select></label>
   {['generic_name','strength','dosage_form','pack_size'].map(k=><label key={k}>{k.replace(/_/g,' ')}<input value={form[k]||''} onChange={e=>setForm({...form,[k]:e.target.value})}/></label>)}
   <label>Status<select value={form.status||'active'} onChange={e=>setForm({...form,status:e.target.value})}><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
   <button className="report-submit" disabled={busy}>{busy?<><LoaderCircle className="spin" size={16}/> Saving…</>:<><Save size={16}/> Save Changes</>}</button>
  </form></div></div>}
 </div>
}
