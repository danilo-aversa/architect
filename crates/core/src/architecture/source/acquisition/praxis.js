let appearance = {theme:"Spectrum", mode:theme, textScale:1, resourceSaver:false};
const storage = {configured:scenario !== "setup", root:"/demo/Praxis", overrides:{}, restartRequired:false};
const page = items => ({items,nextOffset:null});
const lessons = new Map(), attempts = new Map();
let resume = null;

function course(id,title,summary,topics) {
  const entries = topics.map(([name,explanation,prompt,right,other,example],i) => {
    const lessonId = id+"-"+(i+1), ref = {courseId:id, revisionId:"1", lessonId};
    const done = i===0;
    const progress = {completed:done,fullCompletion:done,coreSucceeded:done?["review"]:[],
      advancedSucceeded:[],finalPassed:done,finalEligible:done};
    const question = {id:"concept",objectiveId:"main",prompt,weight:1,critical:false,
      choices:[{id:"a",text:right},{id:"b",text:other}]};
    const activity = {id:"review",kind:"core",title:"Check your understanding",
      instructions:"Select the statement supported by this lesson.",questions:[question],passPercent:100};
    const final = {...activity,id:"final",title:"Apply the idea",instructions:example[0],
      questions:[{...question,id:"application",prompt:example[1],choices:[{id:"a",text:example[2]},{id:"b",text:example[3]}]}]};
    lessons.set(lessonId,{...ref,title:name,anchor:null,progress,objectives:[{id:"main",text:prompt}],
      blocks:[{id:"topic",type:"heading",level:2,text:"How it works"},
        {id:"explanation",type:"text",text:explanation},{id:"example",type:"text",text:example[0]}],
      tasks:[activity],finalAssessment:final});
    return {id:lessonId,title:name,progress};
  });
  return {id,title,summary,available:true,version:1,revisionId:"1",author:"Learning Lab",
    license:"CC BY",language:"English",lessonCount:entries.length,completedCount:1,fullCompletionCount:1,
    revisions:[{revisionId:"1",version:1}],modules:[{id:"foundations",title:"Foundations",lessons:entries}]};
}
const courses = empty ? [] : [
  course("algorithms","Algorithms and data structures","Compare search strategies and their costs.",[
    ["Linear search","Scan each element in order until the target is found or the list ends.",
      "Which input can a linear search handle?","An unsorted list","Only a sorted list",
      ["The list contains 6, 8 and 3.","How many comparisons find 8?","Three","Two"]],
    ["Binary search","Start at the midpoint of a sorted list. Each comparison eliminates one half of the remaining candidates.",
      "What does binary search require?","A sorted list","A list in random order",
      ["The sorted values are 2, 4, 6, 8 and 10. The target is 8.","Which candidates remain after checking 6?","2 and 4","8 and 10"]]
  ]),
  course("systems","Operating systems","Explore scheduling, memory and concurrency.",[
    ["Round-robin scheduling","Each runnable process has a turn. A time limit lets other ready processes run.",
      "What determines the maximum length of one turn?","The time quantum","The number of files",
      ["Two processes A and B share one CPU. Both stay ready.","Who runs when A uses its quantum?","A again","B"]],
    ["Virtual memory","A page table maps virtual pages to physical frames. Processes can have independent mappings.",
      "What stores a page mapping?","A page table","The ready queue",
      ["Two processes use the same virtual address with different page tables.","Must the physical frames be identical?","Yes","No"]]
  ])
];
const lessonFor = ref => {
  const item = lessons.get(ref.lessonId);
  if (!item || item.courseId!==ref.courseId || item.revisionId!==ref.revisionId) throw Error("Unknown lesson");
  return item;
};
window.praxis = {
  getAppearance: async () => appearance,
  setAppearance: async change => (appearance = {...appearance, ...change}),
  getStorage: async () => storage,
  getStorageOperation: async () => null,
  getResume: async () => resume,
  listCourses: async (start=0, count=30) => page(courses.slice(start,start+count)),
  getCourse: async id => courses.find(item => item.id === id),
  getLesson: async ref => structuredClone(lessonFor(ref)),
  saveAnchor: async (ref, blockId) => {
    const item = lessonFor(ref);
    return item.anchor = resume = {...ref,blockId,updatedAt:"2026-01-15T12:00:00Z"};
  },
  listDrafts: async () => page([]),
  listCollections: async () => page([]),
  importCourse: async () => ({status:"cancelled",diagnostics:[]}),
  getCourseCapabilities: async () => ({origin:"imported",editable:false,forkable:false,exportable:false,latestRevisionId:"1"}),
  listAttempts: async (ref,start=0,count=20) => page([...attempts.values()].map(item => item.attempt)
    .filter(item => item.lessonId===ref.lessonId).reverse().slice(start,start+count)),
  submitActivity: async ({submissionId,activityId,answers,...ref}) => {
    if (attempts.has(submissionId)) return {...attempts.get(submissionId),replayed:true};
    const lesson = lessonFor(ref), progress = lesson.progress, final = activityId==="final";
    if (final && !progress.finalEligible || !final && activityId!=="review") throw Error("Unavailable activity");
    const questionId = final?"application":"concept", selectedChoiceId = answers[questionId];
    const passed = selectedChoiceId === (final?"b":"a"), earned = Number(passed);
    const feedback = passed?"You applied the lesson correctly.":"Review the example and try again.";
    const attempt = {...ref,id:submissionId,activityId,submittedAt:"2026-01-15T12:00:00Z",kind:final?"final":"core",
      passed,earned,possible:1,percent:100*earned,evaluatorVersion:1,assistance:"unverified",
      criteria:[{questionId,objectiveId:"main",selectedChoiceId,correct:passed,earned,possible:1,critical:false,feedback}]};
    if (passed && !final) Object.assign(progress,{coreSucceeded:["review"],finalEligible:true});
    if (passed && final && !progress.completed) {
      Object.assign(progress,{finalPassed:true,completed:true,fullCompletion:true});
      const item = courses.find(c => c.id===ref.courseId);
      item.completedCount++;item.fullCompletionCount++;
    }
    const result = {attempt,progress:{...progress},evidence:[],replayed:false};
    attempts.set(submissionId,result);
    return result;
  }
};
if (scenario === "library") openScreen("Open library", () => document.querySelector(".px-course-list"));
if (scenario === "course") openScreen(["Open library","Algorithms and data structures"], () => document.querySelector(".px-course-module"));
if (scenario === "lesson") openScreen(["Open library","Algorithms and data structures","Binary search"], () => document.querySelector(".px-study-document"));
