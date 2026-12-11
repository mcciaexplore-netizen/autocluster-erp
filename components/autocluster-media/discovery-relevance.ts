import { RELEVANCE_TERMS } from './organisation.js';

// A discovery counts only when its own headline names the organisation or a configured person (search-query matches are not evidence).
export function relevantHeadline(title:string){
 const value=' '+title.normalize('NFKC').toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g,' ').trim()+' ';
 return RELEVANCE_TERMS.some(marker=>value.includes(' '+marker.replace(/[^a-z0-9\u0900-\u097f]+/g,' ').trim()+' '));
}
