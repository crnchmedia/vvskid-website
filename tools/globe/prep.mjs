import fs from 'fs';
import * as tc from 'topojson-client';
import * as ts from 'topojson-simplify';
const topo=JSON.parse(fs.readFileSync('node_modules/world-atlas/countries-50m.json'));
delete topo.objects.land;
topo.objects.countries.geometries.forEach(g=>{delete g.properties;delete g.id;});
for (const w of [0.03,0.06,0.1]){
  const p=ts.presimplify(JSON.parse(JSON.stringify(topo)));
  const s=ts.simplify(p,ts.quantile(p,w));
  const f=ts.filter(s,ts.filterWeight(s,0.0001));
  const q=tc.quantize(f,4e4);
  const out=JSON.stringify(q);console.log(w,out.length);
  if(w===0.1) fs.writeFileSync('world.json',out);
}
