import {build} from 'esbuild'
import {compile} from '@vue/compiler-dom'
import {readFile,cp,mkdir} from 'node:fs/promises'
await mkdir('dist',{recursive:true})
await cp('public','dist',{recursive:true})
await build({entryPoints:['client/main.js'],bundle:true,outfile:'dist/app.js',minify:true,target:'chrome92',
  define:{__VUE_OPTIONS_API__:'true',__VUE_PROD_DEVTOOLS__:'false',__VUE_PROD_HYDRATION_MISMATCH_DETAILS__:'false','process.env.NODE_ENV':'"production"'},
  plugins:[{name:'page-templates',setup(b){b.onLoad({filter:/\.html$/},async ({path})=>({
    contents:compile(await readFile(path,'utf8'),{mode:'module',prefixIdentifiers:true}).code,loader:'js'
  }))}}]})
