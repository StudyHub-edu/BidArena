export function initials(name?:string|null){return(name?.trim()||'BA').split(/\s+/).slice(0,2).map(p=>p[0]).join('').toUpperCase()}
export function formatCurrency(amount:number){
 const absoluteAmount=Math.abs(amount)
 if(absoluteAmount>=10_000_000){
  return `₹${new Intl.NumberFormat('en-IN',{maximumFractionDigits:2}).format(amount/10_000_000)} Cr`
 }
 if(absoluteAmount>=100_000){
  return `₹${new Intl.NumberFormat('en-IN',{maximumFractionDigits:2}).format(amount/100_000)} L`
 }
 return new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(amount)
}
export function formatAuctionCurrency(amount:number){
 const absoluteAmount=Math.abs(amount)
 if(absoluteAmount>=10_000_000){
  return `${new Intl.NumberFormat('en-IN',{maximumFractionDigits:2}).format(amount/10_000_000)} Cr`
 }
 if(absoluteAmount>=100_000){
  return `${new Intl.NumberFormat('en-IN',{maximumFractionDigits:2}).format(amount/100_000)} L`
 }
 return new Intl.NumberFormat('en-IN',{maximumFractionDigits:0}).format(amount)
}
export function readableError(error:unknown){
 if(typeof error==='string')return error
 if(typeof error!=='object'||error===null)return'Something went wrong. Please try again.'
 const value=error as{message?:unknown;details?:unknown;hint?:unknown;code?:unknown}
 const rawMessage=typeof value.message==='string'?value.message:error instanceof Error?error.message:''
 const message=rawMessage.replace(/\s*[·-]\s*Code:\s*P0{2,}1\b|\bP0{2,}1\b\s*:?\s*/gi,'').trim()
 const diagnostics=[
 typeof value.code==='string'&&!/^P0{2,}1$/i.test(value.code)?`Code: ${value.code}`:'',
  typeof value.details==='string'?value.details:'',
  typeof value.hint==='string'?`Hint: ${value.hint}`:'',
 ].filter(Boolean)
 return message?[message,...diagnostics].join(' · '):'Something went wrong. Please try again.'
}
export function validateUsername(username:string){return/^[a-zA-Z0-9_]{3,24}$/.test(username)}
