// A listener owns Playwright native-dialog resolution. Stock HTML onboarding
// popups are ordinary DOM, not these dialogs. Never silently confirm an alert,
// prompt or user-initiated navigation in a scenario.
import assert from 'node:assert/strict';
export function handoffDeparture(page){
    let leaving=false,fault;
    const pending=new Set();
    page.on('dialog',dialog=>{
        const expected=leaving && dialog.type()==='beforeunload';
        if(!expected)fault??=Error('unexpected native dialog: '+dialog.type());
        const resolution=(expected?dialog.accept():dialog.dismiss()).catch(error=>{fault??=error;});
        pending.add(resolution);resolution.then(()=>pending.delete(resolution));
    });
    return async function depart(){
        assert.equal(leaving,false,'concurrent browser departure');
        leaving=true;
        try{
            await page.goto('about:blank',{waitUntil:'load'});
            assert.equal(page.url(),'about:blank');
            await Promise.all(pending);
            if(fault)throw fault;
        }finally{leaving=false;}
    };
}
