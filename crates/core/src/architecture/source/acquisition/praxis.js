let appearance = {theme: "Spectrum", mode: theme, textScale: 1, resourceSaver: false};
const storage = {configured: scenario !== "setup", root:"/demo/Praxis", overrides:{}, restartRequired:false};
const courses = empty ? [] : [
  {id:"algorithms", title:"Algorithms and data structures", summary:"Compare search strategies and their costs.", completedCount:2, lessonCount:8},
  {id:"systems", title:"Operating systems", summary:"Explore scheduling, memory and concurrency.", completedCount:1, lessonCount:6}
].map(item => ({...item, available:true, version:"1.0", revisionId:"1", author:"Learning Lab",
  license:"CC BY", language:"English", fullCompletionCount:0, revisions:[], modules:[]}));
const page = items => ({items,nextOffset:null});
window.praxis = {
  getAppearance: async () => appearance,
  setAppearance: async change => (appearance = {...appearance, ...change}),
  getStorage: async () => storage,
  getStorageOperation: async () => null,
  getResume: async () => null,
  listCourses: async (start, count) => page(courses.slice(start,start+count)),
  getCourse: async id => courses.find(course => course.id === id),
  listDrafts: async () => page([]),
  listCollections: async () => page([]),
  getCourseCapabilities: async () => ({canEdit:false,canExport:false})
};
if (scenario === "library") openScreen("Open library");
