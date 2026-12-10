import React,{useEffect,useMemo,useState} from 'react'
import {ArrowLeft,Package,LoaderCircle,Search,RefreshCw,Save,X,Download,Upload,CheckCircle2,AlertTriangle,Database,ChevronLeft,ChevronRight,ShieldCheck} from 'lucide-react'
import {supabase} from './lib/supabase'

const PAGE_SIZE=50
const DB_BATCH=1000
const clean=value=>String(value||'').trim()
const norm=value=>clean(value).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'')
const normCompany=value=>norm(value).replace(/(limited|ltd|private|pvt|company|co|incorporated|inc|llp)$/,'')
const csvCell=value=>'"'+String(value??'').replace(/"/g,'""')+'"'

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

export default function AdminProducts({onBack}){
 const [companies,setCompanies]=useState([]),[divisions,setDivisions]=useState([]),[brands,setBrands]=useState([])
 const [rows,setRows]=useState([]),[total,setTotal]=useState(0),[page,setPage]=useState(0)
 const [query,setQuery]=useState(''),[status,setStatus]=useState('active'),[loading,setLoading]=useState(true),[error,setError]=useState('')
 const [selected,setSelected]=useState(null),[form,setForm]=useState({}),[busy,setBusy]=useState(false)
 const [tab,setTab]=useState('manage'),[fileRows,setFileRows]=useState([]),[fileName,setFileName]=useState(''),[validating,setValidating]=useState(false),[validationDone,setValidationDone]=useState(false),[importing,setImporting]=useState(false),[report,setReport]=useState(''),[previewPage,setPreviewPage]=useState(0),[filterResult,setFilterResult]=useState('all'),[progress,setProgress]=useState({done:0,total:0})
 const [productCount,setProductCount]=useState(0)

 async function loadReferenceData(){
  const [c,d,b]=await Promise.all([
   supabase.from('companies').select('id,company_name,legal_name,short_name,parent_company_id,status').order('company_name'),
   supabase.from('divisions').select('id,company_id,division_name,status').order('division_name'),
   supabase.from('brands').select('id,company_id,division_id,brand_name,status').order('brand_name')
  ])
  if(c.error||d.error||b.error)throw new Error(c.error?.message||d.error?.message||b.error?.message)
  setCompanies(c.data||[]);setDivisions(d.data||[]);setBrands(b.data||[])
 }
 async function loadProducts(nextPage=page){
  setLoading(true);setError('')
  try{
   let q=supabase.from('products').select('id,product_name,company_id,division_id,category_id,brand_id,generic_name,strength,dosage_form,pack_size,normalized_product_name,status',{count:'exact'})
   if(status!=='all')q=q.eq('status',status)
   if(query.trim())q=q.ilike('product_name','%'+query.trim().replace(/[%_]/g,'')+'%')
   const from=nextPage*PAGE_SIZE
   const {data,error:err,count}=await q.order('product_name').range(from,from+PAGE_SIZE-1)
   if(err)throw err
   setRows(data||[]);setTotal(count||0);setPage(nextPage)
  }catch(e){setError(e.message||'Could not load products.')}finally{setLoading(false)}
 }
 async function load(){
  setLoading(true);setError('')
  try{await loadReferenceData();const {count,error:err}=await supabase.from('products').select('id',{count:'exact',head:true});if(err)throw err;setProductCount(count||0);await loadProducts(0)}
  catch(e){setError(e.message||'Could not load catalogue reference data.');setLoading(false)}
 }
 useEffect(()=>{load()},[])
 useEffect(()=>{if(companies.length)loadProducts(0)},[query,status])
 const companyById=useMemo(()=>new Map(companies.map(x=>[x.id,x])),[companies])
 const divisionById=useMemo(()=>new Map(divisions.map(x=>[x.id,x])),[divisions])
 const brandById=useMemo(()=>new Map(brands.map(x=>[x.id,x])),[brands])
 const totalPages=Math.max(1,Math.ceil(total/PAGE_SIZE))

 function edit(row){setSelected(row);setForm({...row})}
 async function save(e){
  e.preventDefault();if(!selected)return
  setBusy(true);setError('')
  const name=clean(form.product_name)
  const patch={product_name:name,normalized_product_name:norm(name),company_id:form.company_id,division_id:form.division_id||null,brand_id:form.brand_id||null,generic_name:clean(form.generic_name)||null,strength:clean(form.strength)||null,dosage_form:clean(form.dosage_form)||null,pack_size:clean(form.pack_size)||null,status:form.status||'active'}
  const duplicate=await supabase.from('products').select('id').eq('company_id',patch.company_id).eq('normalized_product_name',patch.normalized_product_name).neq('id',selected.id).limit(1)
  if(duplicate.error){setError(duplicate.error.message);setBusy(false);return}
  if(duplicate.data?.length){setError('A product with the same normalized name already exists for this company.');setBusy(false);return}
  const r=await supabase.from('products').update(patch).eq('id',selected.id).select().single()
  if(r.error)setError(r.error.message);else{setSelected(null);await loadProducts(page)}
  setBusy(false)
 }

 async function readFile(event){
  const file=event.target.files?.[0];event.target.value='';if(!file)return
  setFileName(file.name);setReport('Reading catalogue file…');setValidationDone(false);setFileRows([]);setFilterResult('all');setPreviewPage(0)
  try{
   const matrix=parseCsv((await file.text()).replace(/^\uFEFF/,''))
   if(!matrix.length)throw new Error('The selected CSV is empty.')
   const headers=matrix[0].map(x=>clean(x).toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' '))
   const find=(...names)=>names.map(n=>headers.indexOf(n.toLowerCase())).find(i=>i>=0)??-1
   const ix={product:find('product name','product'),company:find('company name','company'),brand:find('brand name','brand'),division:find('division name','division'),parent:find('parent company'),generic:find('generic name','generic'),strength:find('strength'),form:find('dosage form','form'),pack:find('pack size')}
   if(ix.product<0||ix.company<0)throw new Error('Required columns Product Name and Company Name are missing.')
   const parsed=matrix.slice(1).map((line,i)=>({line:i+2,product:clean(line[ix.product]),company:clean(line[ix.company]),brand:ix.brand>=0?clean(line[ix.brand]):'',division:ix.division>=0?clean(line[ix.division]):'',parent:ix.parent>=0?clean(line[ix.parent]):'',generic:ix.generic>=0?clean(line[ix.generic]):'',strength:ix.strength>=0?clean(line[ix.strength]):'',form:ix.form>=0?clean(line[ix.form]):'',pack:ix.pack>=0?clean(line[ix.pack]):''})).filter(x=>x.product||x.company)
   setFileRows(parsed);setReport('File loaded: '+parsed.length.toLocaleString()+' non-empty rows. Run validation to compare it with the live KPC database.')
  }catch(e){setReport('Could not read file: '+e.message)}
 }
 async function validateFile(){
  if(!fileRows.length)return
  setValidating(true);setValidationDone(false);setReport('Checking existing product, company, division and brand records…')
  try{
   const productIndex=new Set()
   let offset=0
   while(true){
    const {data,error:err}=await supabase.from('products').select('company_id,normalized_product_name,product_name,strength,dosage_form,pack_size').range(offset,offset+DB_BATCH-1)
    if(err)throw err
    ;(data||[]).forEach(p=>productIndex.add(p.company_id+'|'+(p.normalized_product_name||norm(p.product_name))+'|'+norm(p.strength)+'|'+norm(p.dosage_form)+'|'+norm(p.pack_size)))
    if(!data||data.length<DB_BATCH)break
    offset+=DB_BATCH
   }
   const companyIndex=new Map()
   companies.filter(c=>c.status==='active').forEach(c=>[c.company_name,c.legal_name,c.short_name].filter(Boolean).forEach(n=>{const k=normCompany(n);if(!companyIndex.has(k))companyIndex.set(k,[]);if(!companyIndex.get(k).some(x=>x.id===c.id))companyIndex.get(k).push(c)}))
   const results=[],inFile=new Set()
   for(const row of fileRows){
    const companyMatches=companyIndex.get(normCompany(row.company))||[]
    const company=companyMatches.length===1?companyMatches[0]:null
    const companyState=!row.company?'Missing company':companyMatches.length===0?'Company not found':companyMatches.length>1?'Company match ambiguous':'Company exists'
    const divMatches=company?divisions.filter(d=>d.status==='active'&&d.company_id===company.id&&norm(d.division_name)===norm(row.division)):[],division=divMatches.length===1?divMatches[0]:null
    const brandMatches=company?brands.filter(b=>b.status==='active'&&b.company_id===company.id&&norm(b.brand_name)===norm(row.brand)&&(!row.division||b.division_id===division?.id)):[],brand=brandMatches.length===1?brandMatches[0]:null
    const productKey=company?company.id+'|'+norm(row.product)+'|'+norm(row.strength)+'|'+norm(row.form)+'|'+norm(row.pack):''
    let productState=!row.product?'Missing product name':!company?'Blocked by company match':productIndex.has(productKey)?'Product already exists':inFile.has(productKey)?'Duplicate in uploaded file':'New product'
    if(productKey)inFile.add(productKey)
    const divisionState=!row.division?'Not provided':!company?'Cannot check':division?'Division exists':'Division not found'
    const brandState=!row.brand?'Not provided':!company?'Cannot check':brand?'Brand exists':'Brand not found'
    let outcome=productState==='Product already exists'?'Duplicate':productState==='Duplicate in uploaded file'?'Duplicate in file':!company?'Needs company review':row.division&&!division?'Needs division review':row.brand&&!brand?'Needs brand review':productState==='New product'?'Ready to import':'Needs review'
    results.push({...row,companyId:company?.id||null,divisionId:division?.id||null,brandId:brand?.id||null,companyState,divisionState,brandState,productState,outcome})
   }
   setFileRows(results);setValidationDone(true);setReport('Validation complete. '+results.length.toLocaleString()+' rows checked against current KPC records. Review the classifications before importing. No database records have been changed.')
  }catch(e){setReport('Validation failed: '+(e.message||'Unknown error'))}finally{setValidating(false)}
 }
 const resultCounts=useMemo(()=>fileRows.reduce((a,r)=>{a[r.outcome]=(a[r.outcome]||0)+1;return a},{ }),[fileRows])
 const visibleRows=useMemo(()=>filterResult==='all'?fileRows:fileRows.filter(r=>r.outcome===filterResult),[fileRows,filterResult])
 const previewRows=visibleRows.slice(previewPage*50,previewPage*50+50)
 async function importReady(){
  const ready=fileRows.filter(r=>r.outcome==='Ready to import')
  if(!ready.length){setReport('There are no validated rows ready to import. Resolve the review items first.');return}
  if(!window.confirm('Import '+ready.length.toLocaleString()+' validated products? Existing records will not be overwritten.'))return
  setImporting(true);setProgress({done:0,total:ready.length});setReport('Import started…')
  try{
   let inserted=0
   for(let i=0;i<ready.length;i+=250){
    const batch=ready.slice(i,i+250).map(r=>({product_name:r.product,normalized_product_name:norm(r.product),company_id:r.companyId,division_id:r.divisionId,brand_id:r.brandId,generic_name:r.generic||null,strength:r.strength||null,dosage_form:r.form||null,pack_size:r.pack||null,status:'active'}))
    const {data,error:err}=await supabase.from('products').insert(batch).select('id')
    if(err)throw new Error('Stopped after '+inserted.toLocaleString()+' inserts: '+err.message)
    inserted+=data?.length||batch.length;setProgress({done:inserted,total:ready.length})
   }
   setProductCount(v=>v+inserted);setFileRows(prev=>prev.map(r=>r.outcome==='Ready to import'?{...r,outcome:'Imported',productState:'Imported'}:r))
   setReport('Import completed. '+inserted.toLocaleString()+' products added. Existing products and all records marked for review were left unchanged.')
  }catch(e){setReport('Import stopped safely. '+e.message)}finally{setImporting(false)}
 }
 function downloadReport(){
  const headers=['Source row','Product Name','Company Name','Company Check','Division','Division Check','Brand','Brand Check','Product Check','Result']
  const lines=[headers.map(csvCell).join(',')]
  fileRows.forEach(r=>lines.push([r.line,r.product,r.company,r.companyState||'Not checked',r.division,r.divisionState||'Not checked',r.brand,r.brandState||'Not checked',r.productState||'Not checked',r.outcome||'Not checked'].map(csvCell).join(',')))
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'}));a.href=url;a.download='KPC-product-validation-'+new Date().toISOString().slice(0,10)+'.csv';a.click();URL.revokeObjectURL(url)
 }
 function downloadCurrent(){
  const headers=['Product Name','Brand','Division','Company Name','Parent Company','Composition']
  const lines=[headers.map(csvCell).join(',')]
  rows.forEach(p=>{const c=companyById.get(p.company_id);lines.push([p.product_name,brandById.get(p.brand_id)?.brand_name||'',divisionById.get(p.division_id)?.division_name||'',c?.company_name||'',c?.parent_company_id?companyById.get(c.parent_company_id)?.company_name||'':'',''].map(csvCell).join(','))})
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'}));a.href=url;a.download='KPC-products-page-'+(page+1)+'.csv';a.click();URL.revokeObjectURL(url)
 }

 return <div className="admin-page">
  <div className="admin-head"><div><button className="admin-back" onClick={onBack}><ArrowLeft size={15}/> Dashboard</button><p className="section-kicker">CATALOGUE CONTROL CENTRE</p><h1>Product Management</h1><p>Manage product records and validate large catalogues without loading the full database into one page.</p></div><button className="admin-refresh" onClick={()=>loadProducts(0)} disabled={loading}><RefreshCw size={15}/> Refresh</button></div>
  {error&&<div className="admin-error">{error}</div>}
  <div className="admin-filters" style={{marginBottom:18}}><button className={tab==='manage'?'selected':''} onClick={()=>setTab('manage')}> <Package size={15}/> Product Management</button><button className={tab==='validate'?'selected':''} onClick={()=>setTab('validate')}><ShieldCheck size={15}/> Product Validation & Import</button></div>
  {tab==='manage'?<>
   <div className="admin-stats-grid" style={{marginBottom:18}}><div className="admin-stat-card"><Database size={18}/><strong>{productCount.toLocaleString()}</strong><small>Total products in database</small></div><div className="admin-stat-card"><Building2Icon/><strong>{companies.length.toLocaleString()}</strong><small>Companies loaded for linking</small></div><div className="admin-stat-card"><Package size={18}/><strong>{brands.length.toLocaleString()}</strong><small>Brands · {divisions.length.toLocaleString()} divisions</small></div></div>
   <div className="admin-toolbar"><div className="admin-search"><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search product name…"/></div><div className="admin-filters">{['active','inactive','all'].map(x=><button key={x} className={status===x?'selected':''} onClick={()=>setStatus(x)}>{x==='all'?'All statuses':x[0].toUpperCase()+x.slice(1)}</button>)}</div><button className="admin-refresh" onClick={downloadCurrent} disabled={!rows.length}><Download size={15}/> Export page</button></div>
   <div className="admin-list-head"><strong>{total.toLocaleString()}</strong> matching products · Showing {rows.length?((page*PAGE_SIZE)+1).toLocaleString()+'–'+(page*PAGE_SIZE+rows.length).toLocaleString():'0'} of {total.toLocaleString()} · Database total {productCount.toLocaleString()}</div>
   {loading?<div className="admin-state"><LoaderCircle className="spin" size={20}/> Loading this page…</div>:rows.length?<div className="admin-company-list">{rows.map(p=>{const c=companyById.get(p.company_id);return <button className="admin-company-card" key={p.id} onClick={()=>edit(p)}><span className="admin-company-icon"><Package size={18}/></span><span className="admin-company-copy"><strong>{p.product_name}</strong><span>{c?.company_name||'Company not linked'}{p.division_id?' · '+(divisionById.get(p.division_id)?.division_name||'Division unavailable'):''}{p.brand_id?' · '+(brandById.get(p.brand_id)?.brand_name||'Brand unavailable'):''}</span><small>{[p.generic_name,p.strength,p.dosage_form,p.pack_size].filter(Boolean).join(' · ')||'No additional details'}</small></span><span className={`admin-company-status ${p.status}`}>{p.status}</span></button>})}</div>:<div className="result-state">No products found for this search.</div>}
   <div className="admin-toolbar" style={{justifyContent:'space-between',marginTop:16}}><button className="admin-refresh" disabled={page===0||loading} onClick={()=>loadProducts(page-1)}><ChevronLeft size={15}/> Previous</button><span className="admin-help">Page {page+1} of {totalPages}</span><button className="admin-refresh" disabled={page+1>=totalPages||loading} onClick={()=>loadProducts(page+1)}>Next <ChevronRight size={15}/></button></div>
  </>:<>
   <div className="admin-card" style={{padding:20,marginBottom:16}}><h2>Upload catalogue for validation</h2><p>Choose a CSV containing Product Name and Company Name. Brand and Division columns are optional but recommended. The file is checked against existing KPC companies, divisions, brands and products before anything is inserted.</p><label className="admin-refresh" style={{display:'inline-flex',alignItems:'center',gap:8,cursor:validating||importing?'wait':'pointer'}}><Upload size={16}/> Select CSV catalogue<input type="file" accept=".csv,text/csv" onChange={readFile} disabled={validating||importing} style={{display:'none'}}/></label>{fileName&&<p className="admin-help" style={{marginTop:10}}>Selected: {fileName} · {fileRows.length.toLocaleString()} rows</p>}<div className="admin-help" style={{marginTop:10}}>For large files, parsing and validation run in batches of database requests. The screen displays only 50 preview rows at a time. Import runs in 250-record database batches and can be resumed by re-validating after an interrupted run.</div><button className="report-submit" style={{marginTop:14,maxWidth:240}} onClick={validateFile} disabled={!fileRows.length||validating||importing}>{validating?<><LoaderCircle className="spin" size={16}/> Validating…</>:<><ShieldCheck size={16}/> Validate against database</>}</button></div>
   {report&&<div className="admin-help" style={{whiteSpace:'pre-wrap',marginBottom:14}}>{report}{importing&&<div style={{marginTop:8}}>Imported {progress.done.toLocaleString()} / {progress.total.toLocaleString()}<progress value={progress.done} max={progress.total} style={{width:'100%'}}/></div>}</div>}
   {validationDone&&<><div className="admin-stats-grid" style={{marginBottom:16}}>{[['Ready to import',resultCounts['Ready to import']||0],['Duplicate',resultCounts.Duplicate||0],['Duplicate in file',resultCounts['Duplicate in file']||0],['Needs review', (resultCounts['Needs company review']||0)+(resultCounts['Needs division review']||0)+(resultCounts['Needs brand review']||0)]].map(([label,count])=><div className="admin-stat-card" key={label}><strong>{count.toLocaleString()}</strong><small>{label}</small></div>)}</div><div className="admin-toolbar"><select value={filterResult} onChange={e=>{setFilterResult(e.target.value);setPreviewPage(0)}}><option value="all">All results</option>{[...new Set(fileRows.map(r=>r.outcome))].map(x=><option key={x} value={x}>{x}</option>)}</select><button className="admin-refresh" onClick={downloadReport}><Download size={15}/> Download validation report</button><button className="report-submit" style={{margin:0}} onClick={importReady} disabled={importing||!(resultCounts['Ready to import']>0)}>{importing?<LoaderCircle className="spin" size={16}/>:<CheckCircle2 size={16}/>} Import validated products</button></div><div className="admin-list-head">Showing {visibleRows.length.toLocaleString()} rows · Preview {visibleRows.length?previewPage*50+1:0}–{Math.min((previewPage+1)*50,visibleRows.length)} of {visibleRows.length.toLocaleString()}</div><div className="admin-company-list">{previewRows.map(r=><div className="admin-company-card" key={r.line}><span className="admin-company-icon"><Package size={18}/></span><span className="admin-company-copy"><strong>{r.product||'(Missing product name)'}</strong><span>{r.company||'(Missing company)'} · {r.brand||'No brand'} · {r.division||'No division'}</span><small>{r.productState} · {r.companyState} · {r.divisionState} · {r.brandState}</small></span><span className="admin-company-status">{r.outcome}</span></div>)}</div><div className="admin-toolbar" style={{justifyContent:'space-between',marginTop:14}}><button className="admin-refresh" disabled={previewPage===0} onClick={()=>setPreviewPage(x=>x-1)}><ChevronLeft size={15}/> Previous</button><span className="admin-help">Preview page {previewPage+1} / {Math.max(1,Math.ceil(visibleRows.length/50))}</span><button className="admin-refresh" disabled={(previewPage+1)*50>=visibleRows.length} onClick={()=>setPreviewPage(x=>x+1)}>Next <ChevronRight size={15}/></button></div></>}
  </>}
  {selected&&<div className="report-overlay" onMouseDown={e=>e.target===e.currentTarget&&!busy&&setSelected(null)}><div className="report-modal admin-edit-modal"><button className="report-close" onClick={()=>!busy&&setSelected(null)}><X size={18}/></button><p className="section-kicker">PRODUCT RECORD</p><h2>Edit Product Details</h2><form onSubmit={save}>
   <label>Product name<input required value={form.product_name||''} onChange={e=>setForm({...form,product_name:e.target.value})}/></label>
   <label>Company<select required value={form.company_id||''} onChange={e=>setForm({...form,company_id:e.target.value,division_id:null,brand_id:null})}>{companies.map(x=><option key={x.id} value={x.id}>{x.company_name}</option>)}</select></label>
   <label>Division<select value={form.division_id||''} onChange={e=>setForm({...form,division_id:e.target.value||null,brand_id:null})}><option value="">Not assigned</option>{divisions.filter(x=>x.company_id===form.company_id).map(x=><option key={x.id} value={x.id}>{x.division_name}</option>)}</select></label>
   <label>Brand<select value={form.brand_id||''} onChange={e=>setForm({...form,brand_id:e.target.value||null})}><option value="">Not assigned</option>{brands.filter(x=>x.company_id===form.company_id&&(!form.division_id||x.division_id===form.division_id)).map(x=><option key={x.id} value={x.id}>{x.brand_name}</option>)}</select></label>
   {['generic_name','strength','dosage_form','pack_size'].map(k=><label key={k}>{k.replace(/_/g,' ')}<input value={form[k]||''} onChange={e=>setForm({...form,[k]:e.target.value})}/></label>)}
   <label>Status<select value={form.status||'active'} onChange={e=>setForm({...form,status:e.target.value})}><option value="active">Active</option><option value="inactive">Inactive</option></select></label><button className="report-submit" disabled={busy}>{busy?<><LoaderCircle className="spin" size={16}/> Saving…</>:<><Save size={16}/> Save Changes</>}</button>
  </form></div></div>}
 </div>
}
function Building2Icon(){return <Package size={18}/>}
