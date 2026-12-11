const die=document.querySelector("#die"),history=document.querySelector("#history");
let rolls=JSON.parse(localStorage.getItem("rolls")||"[]");
function draw(){die.textContent=rolls.at(-1)??"–";history.replaceChildren(...rolls.slice().reverse().map(n=>{const row=document.createElement("li");row.textContent=n;return row;}));}
document.querySelector("#roll").addEventListener("click",()=>{const result=Math.floor(Math.random()*6)+1;rolls.push(result);localStorage.setItem("rolls",JSON.stringify(rolls));draw();die.classList.remove("rolling");void die.offsetWidth;die.classList.add("rolling");});
draw();