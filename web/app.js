const input=document.querySelector('#pairingFile');
const dropzone=document.querySelector('#dropzone');
const result=document.querySelector('#result');
const output=document.querySelector('#output');
const errorBox=document.querySelector('#error');
const fileMeta=document.querySelector('#fileMeta');
const toggle=document.querySelector('#toggle');
let rawText='';let revealed=false;
function showError(message){errorBox.textContent=message;errorBox.hidden=false;}
function maskSecrets(text){return text.replace(/(<key>[^<]*(?:Pair|Secret|Token|Certificate|Escrow|HostID|SystemBUID)[^<]*<\\/key>\\s*<string>)[^<]*(<\\/string>)/gi,'$1[REDACTED]$2');}
function render(){output.textContent=revealed?rawText:maskSecrets(rawText);toggle.textContent=revealed?'Hide values':'Show values';}
async function loadFile(file){errorBox.hidden=true;if(!file)return;if(file.size>2097152)return showError('File is larger than the 2 MB safety limit.');try{rawText=await file.text();if(!rawText.trim())throw new Error('The selected file is empty.');if(!rawText.includes('<plist')&&!rawText.includes('bplist'))throw new Error('This does not look like an XML or binary plist.');if(rawText.includes('bplist'))throw new Error('This is a binary plist. Export it as XML plist first. The file has not been uploaded.');document.querySelector('#fileName').textContent=file.name;fileMeta.hidden=false;fileMeta.textContent=file.name+' · '+(file.size/1024).toFixed(1)+' KB · processed locally';revealed=false;render();result.hidden=false;}catch(err){showError(err.message);result.hidden=true;}}
input.addEventListener('change',()=>loadFile(input.files[0]));
toggle.addEventListener('click',()=>{revealed=!revealed;render();});
document.querySelector('#clear').addEventListener('click',()=>{input.value='';rawText='';revealed=false;result.hidden=true;fileMeta.hidden=true;errorBox.hidden=true;});
['dragenter','dragover'].forEach(name=>dropzone.addEventListener(name,event=>{event.preventDefault();dropzone.classList.add('drag');}));
['dragleave','drop'].forEach(name=>dropzone.addEventListener(name,event=>{event.preventDefault();dropzone.classList.remove('drag');}));
dropzone.addEventListener('drop',event=>loadFile(event.dataTransfer.files[0]));
