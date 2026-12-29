// Exercise the shared approval pager in a simulated TUI. Forward the rendered preview
// to the disposable RPC client for each explicit permission decision.
import assert from 'node:assert/strict';
import type {ExtensionAPI} from '@earendil-works/pi-coding-agent';
import {visibleWidth} from '@earendil-works/pi-tui';
import implementation from '../../../extensions/implementation.ts';

export default function planningPages(pi:ExtensionAPI) {
  implementation({...pi,registerCommand(name,command) {
    if (!['pi-implement','pi-plan','pi-resume','pi-milestone','pi-verify','pi-review','pi-audit','pi-revise'].includes(name)) return pi.registerCommand(name,command);
    pi.registerCommand(name,{...command,async handler(args,ctx) {
      let preview:string | undefined;
      const ui = {...ctx.ui,
        async custom(factory:any) {
          const render = (columns:number) => {
            const tui = {terminal:{columns,rows:14},requestRender() {}};
            const keys = {getKeys:(key:string)=>[key],matches:(input:string,key:string)=>input===key};
            let done:boolean | undefined;
            const component = factory(tui,{bold:(text:string)=>text},keys,(ok:boolean)=>{done=ok;});
            const rows:string[] = [];
            try {
              for (let page=1;done===undefined && page<=100;page++) {
                const lines:string[] = component.render(columns);
                assert(lines[0].startsWith(`${page}/`));
                assert(lines.every(line=>visibleWidth(line)<=columns));
                rows.push(...lines.slice(1,-2));
                component.handleInput('tui.select.confirm');
                if (done===undefined) component.handleInput('tui.select.confirm'); // buffered press must not skip a page
              }
              assert.equal(done,true);
              return rows;
            } finally { component.dispose(); }
          };
          const wide = render(1024);
          assert.equal(render(42).join(''),wide.join(''));
          preview = wide.join('\n');
          return true;
        },
        async input(title:string,placeholder?:string,options?:Parameters<typeof ctx.ui.input>[2]) {
          const text = preview;
          preview = undefined;
          return ctx.ui.input(text ? `${title}\n${text}` : title,placeholder,options);
        },
        async select(title:string,options:string[]) {
          assert(preview && options.length===2 && options[0]==='Cancel');
          const message = preview;
          preview = undefined;
          return options[await ctx.ui.confirm(title,message) ? 1 : 0];
        }
      };
      await command.handler(args,{...ctx,mode:'tui',ui} as typeof ctx);
    }});
  }});
}
