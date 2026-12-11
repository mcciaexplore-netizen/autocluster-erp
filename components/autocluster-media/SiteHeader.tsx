'use client';
import {useState} from 'react';
export type SiteSection='archive'|'reports'|'about';
export default function SiteHeader({active,onNavigate}:{active:SiteSection;onNavigate:(section:SiteSection)=>void}){
 const [menu,setMenu]=useState(false);
 const labels:[SiteSection,string][]=[['archive','Archive'],['reports','Reports'],['about','About']];
 return <header className="site-header"><span className="brand-spacer" aria-hidden="true"/><nav id="primary-navigation" className={menu?'primary-nav open':'primary-nav'} aria-label="Main navigation">{labels.map(([id,label])=><button key={id} className={active===id?'active':''} aria-current={active===id?'page':undefined} onClick={()=>{onNavigate(id);setMenu(false)}}>{label}</button>)}</nav><button className="header-menu" aria-expanded={menu} aria-controls="primary-navigation" onClick={()=>setMenu(v=>!v)}>{menu?'Close menu':'Menu'}</button></header>;
}
