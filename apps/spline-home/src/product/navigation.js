export const VIEWS=Object.freeze(['home','worlds','imagination','files','academy']);
export const LINKS=Object.freeze({
  studio:'/studio/',create:'/studio/?authoring=new&page=world',generate:'/studio/?page=build',
  assets:'/studio/?page=assets',agent:'/studio/?page=agent',shared:'/studio/?page=worlds&collection=shared',
  district:'/apps/life/?mode=host',musicHall:'/apps/life/#music-hall',starter:'/starter/',examples:'/examples/',observatory:'/observatory/'
});
const aliases={templates:'worlds',community:'worlds',design:'imagination',arena:'academy',scene:'worlds',generate:'home'};
export function readProductRoute(location){
  const hash=location.hash.replace(/^#\/?/,'').split('?')[0];
  const view=aliases[hash]||hash;
  return VIEWS.includes(view)?view:/^\/imagination(?:\/index\.html|\/)?$/.test(location.pathname)?'imagination':'home';
}
export function productUrl(view){
  return view==='imagination'?'/imagination/':view==='home'?'/':'/#/'+(VIEWS.includes(view)?view:'home');
}
export const builtinUrl=id=>'/studio/?page=world&world='+encodeURIComponent(id);
export const draftUrl=draft=>'/studio/?page=world&'+(draft.kind==='code-project'?'codeProject':'authoring')+'='+encodeURIComponent(draft.id);
