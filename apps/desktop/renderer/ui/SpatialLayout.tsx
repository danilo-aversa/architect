import {SpatialLayout as Pattern,type SpatialLayoutProps} from "../../../../crates/core/templates/layout-patterns/ui/SpatialLayout.js";
import dashboard from "../../../../crates/core/templates/layout-patterns/dashboard.json";
import contextual from "../../../../crates/core/templates/layout-patterns/contextual-workspace.json";
import gallery from "../../../../crates/core/templates/layout-patterns/gallery.json";
import canvas from "../../../../crates/core/templates/layout-patterns/canvas.json";
const contracts={dashboard,"contextual-workspace":contextual,gallery,canvas};
export function SpatialLayout({family,...props}:Omit<SpatialLayoutProps,"contract">&{family:keyof typeof contracts}){
 return <Pattern {...props} contract={contracts[family] as SpatialLayoutProps["contract"]}/>;
}
