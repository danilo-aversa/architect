// Local study of a coherent 24-unit outline family. Original geometry, no new
// package dependencies. Preserve the existing brand and fall back for uncommon glyphs.
import {Icon as ExistingIcon,type IconName} from "./Icon.js";
export type {IconName} from "./Icon.js";
const paths:Partial<Record<IconName,readonly string[]>>={
 add:["M12 5v14","M5 12h14"],minus:["M5 12h14"],close:["m6 6 12 12","M18 6 6 18"],check:["m5 12 4 4 10-10"],
 next:["m9 6 6 6-6 6"],previous:["m15 6-6 6 6 6"],up:["m6 15 6-6 6 6"],down:["m6 9 6 6 6-6"],expand:["m6 9 6 6 6-6"],
 tasks:["M9 6h11","M9 12h11","M9 18h11","m3 6 1 1 2-2","m3 12 1 1 2-2","m3 18 1 1 2-2"],
 clock:["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20","M12 6v6l4 2"],
 success:["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20","m7 12 3 3 7-7"],
 error:["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20","m9 9 6 6","m15 9-6 6"],
 info:["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20","M12 11v5","M12 7h.01"],
 warning:["M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3Z","M12 9v4","M12 17h.01"],
 chat:["M20 11a7 7 0 0 1-7 7H8l-5 3 1.5-5A7 7 0 1 1 20 11Z","M8 10h8","M8 13h5"],
 bell:["M18 8a6 6 0 0 0-12 0c0 6-2 7-3 9h18c-1-2-3-3-3-9","M10 21h4"],
 refresh:["M20 7a9 9 0 1 0 1 9","M20 3v5h-5"],
 menu:["M4 6h16","M4 12h16","M4 18h16"],more:["M5 12h.01","M12 12h.01","M19 12h.01"],
 map:["m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3Z","M9 3v15","M15 6v15"],
 library:["M5 3h12a2 2 0 0 1 2 2v16H6a3 3 0 0 1-3-3V5a2 2 0 0 1 2-2Z","M3 17h16","M7 7h8","M7 11h6"],
 architecture:["M3 3h6v6H3Z","M15 3h6v6h-6Z","M9 15h6v6H9Z","M6 9v3h12V9","M12 12v3"],
 lab:["M9 3h6","M10 3v7L4 19a1.5 1.5 0 0 0 1.3 2h13.4a1.5 1.5 0 0 0 1.3-2l-6-9V3","M7.5 15h9"],
 settings:["M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6","m10 3-.8 2.4-2 .9-2.4-.7L3 8.6l1.8 1.8v3.2L3 15.4l1.8 3 2.4-.7 2 .9.8 2.4h4l.8-2.4 2-.9 2.4.7 1.8-3-1.8-1.8v-3.2L21 8.6l-1.8-3-2.4.7-2-.9L14 3Z"],
 studio:["m8 6-6 6 6 6","m16 6 6 6-6 6","m14 4-4 16"],
 folder:["M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"],
 file:["M6 3h8l5 5v13H6Z","M14 3v6h5","M9 13h7","M9 17h7"],
 external:["M13 4h7v7","m20 4-9 9","M19 13v6H5V5h6"],
 link:["m10 13 4-4","m8 16-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0","m16 8 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0"],
 view:["M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z","M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6"],
 pin:["M9 3h6l-1 6 4 4v2H6v-2l4-4-1-6","M12 15v6"],
 remove:["M4 6h16","M9 6V3h6v3","m6 6 1 15h10l1-15","M10 10v7","M14 10v7"],
 maximize:["M5 5h14v14H5Z"],restore:["M8 5h11v11","M5 8h11v11H5Z"],
 search:["M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14","m15 15 6 6"],
 edit:["m14 5 5 5","m4 20 1-5L16 4l4 4L9 19Z"],
 document:["M3 4h8a2 2 0 0 1 2 2v15a5 5 0 0 0-4-2H3Z","M13 6a2 2 0 0 1 2-2h6v15h-4a5 5 0 0 0-4 2"],
 office:["M3 4h18v16H3Z","M3 9h18","M9 9v11"],
 archive:["M3 4h18v5H3Z","M5 9v12h14V9","M10 13h4"],
 github:["M6 3v12","M18 9v3c0 3-2 5-6 5H8","M6 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4","M6 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4","M18 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4"],
};
export function Icon(props:Parameters<typeof ExistingIcon>[0]){
 const {name,size="standard",tone,busy=false,instanceId}=props;
 const geometry=paths[name];
 if(!geometry||busy)return <ExistingIcon {...props}/>;
 return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="wb-icon wx-outline-icon" data-composition-id={instanceId} data-icon-name={name} data-size={size} data-tone={tone} aria-hidden="true" focusable="false">{geometry.map((d,i)=><path key={i} d={d}/>)}</svg>;
}
