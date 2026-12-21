export function paymentReview(reason?:string|null){
  if(reason?.startsWith('Customer approval'))return 'Customer approval required';
  if(reason?.startsWith('Booking ended'))return 'Booking ended or changed';
  if(reason?.startsWith('Payment confirmed after'))return 'Hold expired or released';
  return 'Check payment and booking records';
}
