const {zip}=require("./xlsx-fixture.cjs");

const word="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const pkg="http://schemas.openxmlformats.org/package/2006/relationships";
const p=text=>"<w:p><w:r><w:t>"+text+"</w:t></w:r></w:p>";
const heading=(style,text)=>'<w:p><w:pPr><w:pStyle w:val="'+style+'"/></w:pPr><w:r><w:t>'+text+"</w:t></w:r></w:p>";

function fixture(){
 return {
  "[Content_Types].xml":'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
  "_rels/.rels":'<Relationships xmlns="'+pkg+'"><Relationship Id="main" Type="'+rel+'/officeDocument" Target="word/document.xml"/></Relationships>',
  "word/document.xml":'<w:document xmlns:w="'+word+'" xmlns:r="'+rel+'"><w:body>'+
   p("Intro à è # literal")+heading("Heading1","Overview")+
   '<w:p><w:r><w:t xml:space="preserve">Read </w:t></w:r><w:hyperlink r:id="doc"><w:r><w:t>reference</w:t></w:r></w:hyperlink><w:r><w:t xml:space="preserve"> and </w:t></w:r><w:hyperlink r:id="local"><w:r><w:t>local label</w:t></w:r></w:hyperlink></w:p>'+
   heading("CustomSubheading","Details")+
   "<w:tbl><w:tr><w:tc>"+p("First cell")+"</w:tc><w:tc>"+p("007")+"</w:tc></w:tr></w:tbl>"+
   '<w:p><w:r><w:instrText>INCLUDETEXT &quot;secret.txt&quot;</w:instrText><w:t>Visible field result</w:t></w:r></w:p>'+
   "</w:body></w:document>",
  "word/_rels/document.xml.rels":'<Relationships xmlns="'+pkg+'"><Relationship Id="doc" Type="'+rel+'/hyperlink" Target="https://example.test/guide(a)" TargetMode="External"/><Relationship Id="local" Type="'+rel+'/hyperlink" Target="file:///C:/Secret" TargetMode="External"/><Relationship Id="styles" Type="'+rel+'/styles" Target="styles.xml"/></Relationships>',
  "word/styles.xml":'<w:styles xmlns:w="'+word+'"><w:style w:type="paragraph" w:styleId="CustomSubheading"><w:basedOn w:val="SharedSubheading"/></w:style><w:style w:type="paragraph" w:styleId="SharedSubheading"><w:basedOn w:val="Heading2"/></w:style></w:styles>'
 };
}

module.exports={zip,fixture};
