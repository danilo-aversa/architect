//! Validate author-owned spatial data before a revision can be saved.
use super::*;

fn integer(v:&Value,min:u64,max:u64)->Result<u64>{
    let n=v.as_u64().context("Expected integer spatial dimension")?;
    ensure!((min..=max).contains(&n),"Invalid spatial dimension");
    Ok(n)
}
fn rail(v:&Value)->Result<u64>{
    let min=integer(&v["min"],100,1000)?;
    let max=integer(&v["max"],min,1600)?;
    integer(&v["default"],min,max)?;
    integer(&v["step"],1,100)?;
    Ok(max)
}
fn padding(v:&Value)->Result<()> {
    let a=v.as_array().context("Expected three spatial padding values")?;
    ensure!(a.len()==3,"Expected three spatial padding values");
    for n in a{integer(n,0,128)?;}
    Ok(())
}
pub(super) fn owner_key(c:&Connection,p:&str,m:&Value,tree:&Tree)->Result<Option<String>>{
    if m["component"]["role"]!="spatial-layout"{return Ok(None)}
    ensure!(m["component"]["lockImports"]==true && m["component"]["contractPath"]=="spatial-layout.json",
        "Spatial layouts require managed imports and spatial-layout.json");
    let file=tree.get("spatial-layout.json").context("Missing spatial layout contract")?;
    let bytes=blob(c,p,s(file,"hash")?)?;
    ensure!(bytes.len()<=16384,"Spatial layout contract too large");
    let v:Value=serde_json::from_slice(&bytes)?;
    ensure!(v["version"]==1,"Unknown spatial layout contract version");
    let key=s(&v,"key")?;
    ensure!(key.starts_with("layout.")&&key.len()>7&&key.len()<=107&&key.bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()||b".-".contains(&b)),"Invalid spatial layout key");
    integer(&v["tolerance"],0,2)?;
    let kind=s(&v,"kind")?;
    if kind=="master-detail" {
        ensure!(m["component"]["module"]=="ui/MasterDetail.tsx"&&m["component"]["export"]=="MasterDetail","Incompatible Master-detail export");
        let max=rail(&v["rail"])?;
        integer(&v["compactAt"],max+160,4096)?;
        integer(&v["header"]["height"],24,128)?;
        integer(&v["header"]["bottomBorder"],0,4)?;
        integer(&v["splitter"],4,32)?;
        let a=&v["article"];
        integer(&a["maxWidth"],200,4096)?;padding(&a["padding"])?;integer(&a["gap"],0,128)?;
        let medium=integer(&a["medium"]["at"],2,4096)?;
        integer(&a["narrow"]["at"],1,medium-1)?;
        for k in ["medium","narrow"]{padding(&a[k]["padding"])?;integer(&a[k]["gap"],0,128)?;}
        integer(&a["short"]["at"],1,4096)?;
        for k in ["top","bottom","gap"]{integer(&a["short"][k],0,128)?;}
    } else {
        ensure!(matches!(kind,"dashboard"|"contextual-workspace"|"gallery"|"canvas"),"Unknown spatial family");
        ensure!(m["component"]["module"]=="ui/SpatialLayout.tsx"&&m["component"]["export"]=="SpatialLayout","Incompatible spatial layout export");
        for k in ["inset","compactInset","gap"]{integer(&v[k],0,128)?;}
        integer(&v["headerHeight"],24,128)?;
        let min=if matches!(kind,"canvas"|"contextual-workspace"){integer(&v["splitter"],4,32)?;rail(&v["rail"])?+160}else{200};
        integer(&v["compactAt"],min,4096)?;
        if kind=="dashboard"{integer(&v["primaryWeight"],20,80)?;}
        if kind=="gallery"{integer(&v["cardMin"],80,1024)?;}
    }
    ensure!(tree.contains_key(s(&m["component"],"module")?),"Missing executable layout module");
    Ok(Some(key.to_owned()))
}
