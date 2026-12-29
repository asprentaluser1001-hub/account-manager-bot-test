export type DirectPlan = {hours:number; label:string; amount:number|null};
export const directHours = (hours:number) => [24,168,720].includes(hours);

export function DirectPlans({plans,contact,mini=false,only,orderId}:{
  plans:DirectPlan[];contact?:string;mini?:boolean;only?:number;orderId?:string
}){
  const options=plans.filter(plan=>!only||plan.hours===only);
  if(!options.length)return null;
  return <section className={mini?'mini-feature':'checkout-card checkout-form'} style={{marginBlock:16}}>
    <h2>{orderId?'Check your booking':'Book directly with the admin'}</h2>
    <p className={mini?'mini-hint':'checkout-note'}>{orderId
      ?'If you already paid, do not pay again. Send order '+orderId+' to the admin for confirmation.'
      :'Check availability before paying. Pay the admin directly only after they confirm your dates.'}</p>
    {options.map(plan=>{
      const text=orderId?'Hi, can you check my booking '+orderId+'?':'Hi, is the '+plan.label+' package available? Please confirm the dates and price before I pay.';
      const link=contact?.startsWith('https://t.me/')?contact.split('?')[0]+'?text='+encodeURIComponent(text):contact;
      return <div key={plan.hours} style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,flexWrap:'wrap',paddingBlock:10,borderTop:'1px solid #8295a544'}}>
        <div><strong>{plan.label}</strong><div style={{fontSize:14}}>{plan.amount===null?'Ask for price':'₹'+plan.amount.toLocaleString('en-IN')}</div></div>
        {link&&<a className={mini?'mini-extend':'checkout-primary'} style={{width:'auto',margin:0,padding:'10px 14px',fontSize:14,textDecoration:'none'}}
          aria-label={'Contact admin for '+plan.label} href={link} onClick={event=>{
            const app=window.Telegram?.WebApp;
            if(mini&&link.startsWith('https://t.me/')&&app?.openTelegramLink){
              try{app.openTelegramLink(link);event.preventDefault()}catch{/* Use the regular link. */}
            }
          }}>Contact admin</a>}
      </div>;
    })}
    {!contact&&<p>Contact the admin through the Telegram bot. Online payment is unavailable for these packages.</p>}
  </section>;
}
