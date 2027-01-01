'use strict';
// Synthetic controller regression for the board, its active group and the saved file.
const assert=require('node:assert/strict');
const path=require('node:path');
const {createHarness}=require('./facs15_contract_harness.cjs');
const assets=path.resolve(process.argv[2]||path.join(__dirname,'../assets/report'));
async function check(){
 const h=createHarness(assets);
 await h.setup();
 const {app,element}=h;
 app.setupReviewControls();
 const board=app.board;
 board.setLayout('quad');await h.ready();
 const active=board.activePanel(), entry=active.config.entryId;
 const click=async id=>{await element(id).onclick();await h.ready();};
 await click('board-pin');
 await click('board-fill');
 assert.equal(app.state.ui.plotBoard.panels[0].config.entryId,entry);
 assert.equal(app.state.ui.plotBoard.panels[1].config.entryId,'s2');
 assert.equal(board.activePanel().config.entryId,'s2');
 assert.equal(app.state.ui.plotBoard.panels[3].config,null);
 assert.equal(element('board-next').disabled,true);
 await click('overview-toggle');
 assert.equal(element('overview-toggle').getAttribute('aria-pressed'),'true');
 assert.ok(app.state.ui.overview);
 assert.ok(Object.values(app.state.ui.boardReferences).some(r=>r.panelId===active.id&&r.entryId===entry));
 const saved=await h.saveHTML();
 const reopened=createHarness(assets,{html:saved});await reopened.setup();
 reopened.app.setupReviewControls();
 assert.equal(reopened.app.state.ui.overview,true);
 assert.equal(reopened.element('board-pin').getAttribute('aria-pressed'),'true');
 assert.equal(reopened.app.state.ui.plotBoard.panels[0].config.entryId,entry);
 await click('board-pin');
 assert.equal(element('board-pin').getAttribute('aria-pressed'),'false');
 assert.equal(app.workspace.samePlan({transforms:{a:1,b:2}},{transforms:{b:2,a:1}}),true);
 assert.equal(app.workspace.samePlan({gates:['a','b']},{gates:['b','a']}),false);
 console.log('PASS pinned reference, partial page, overview, reopen, plan equivalence');
}
check().catch(error=>{console.error(error);process.exitCode=1;});
