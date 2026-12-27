// Fictional profiles. One primary target per positive query, no placement decisions.
// Lock the reference cases before evaluating. A separate reviewer can replace the labels.
export const profiles = {
    web: ["TypeScript, JavaScript, React.js, Next.js, CSS, accessibility"],
    api: ["Node.js, PostgreSQL, REST APIs, Docker", "Built a Redis caching layer for booking requests"],
    mobile: ["Kotlin, Android, Jetpack Compose, SQLite"],
    java: ["Java, Spring Boot, Hibernate, Maven, JUnit"],
    controls: ["C, microcontrollers, embedded systems, firmware, UART"],
    systems: ["C++, Linux, OpenGL, memory management"],
    dotnet: ["C#, .NET, ASP.NET Core, Entity Framework"],
    analytics: ["Power BI, Excel, SQL, data visualization", "Created Tableau dashboards for inventory"],
    ml: ["Python, scikit-learn, machine learning, feature engineering, pandas"],
    cloud: ["Kubernetes, Terraform, AWS, CI/CD, deployment automation"],
    civil: ["AutoCAD, surveying, construction planning", "Prepared a bill of quantities and cost estimates"],
    mechanical: ["SolidWorks, thermodynamics, manufacturing, machining"],
    electronics: ["VLSI, digital electronics, Verilog, circuit design"],
    finance: ["Financial accounting, budgeting, Excel, corporate finance"],
    marketing: ["Marketing strategy, market research, customer segmentation, sales forecasting"],
    people: ["Recruitment, employee onboarding, HR operations, training"],
};
const exact = [
    ["ReactJS and TS", "web"], ["NodeJS with Postgres", "api"], ["Jetpack Compose", "mobile"],
    ["Java", "java"], ["C programming", "controls"], ["C++", "systems"], ["C# and .NET", "dotnet"],
    ["powerbi", "analytics"], ["ML and sklearn", "ml"], ["K8s", "cloud"], ["Auto CAD", "civil"],
    ["SolidWorks", "mechanical"], ["Verilog", "electronics"], ["Financial accounting", "finance"],
    ["Customer segmentation", "marketing"], ["Employee onboarding", "people"],
];
const natural = [
    ["Make websites usable with a keyboard and a screen reader", "web"],
    ["Build an HTTP service with a relational database", "api"],
    ["Develop a native app for Android phones", "mobile"],
    ["Write unit tests for a Spring service", "java"],
    ["Program sensors on a small embedded board", "controls"],
    ["Render 3D graphics and manage memory in Linux", "systems"],
    ["Build a Microsoft backend with Entity Framework", "dotnet"],
    ["Turn inventory figures into charts for managers", "analytics"],
    ["Train a model to predict outcomes from tabular data", "ml"],
    ["Automate cloud infrastructure and container deployments", "cloud"],
    ["Plan a building site and draft construction drawings", "civil"],
    ["Design mechanical parts for a factory", "mechanical"],
    ["Model digital logic for a chip", "electronics"],
    ["Plan a budget and reconcile financial statements", "finance"],
    ["Group customers and predict next quarter sales", "marketing"],
    ["Hire staff and help new employees settle in", "people"],
];
const evidence = [["Redis caching","api"],["Tableau dashboards","analytics"],["bill of quantities","civil"]];
const unrelated = ["Veterinary radiology","Classical violin performance","Marine archaeology","Japanese translation"];
// Written after initial calibration. Run unchanged against both SQL versions.
const challenge = [
    ["Web client with accessible UI and a typed React app", "web"],
    ["Cache PostgreSQL query results behind an API", "api"],
    ["Build a phone app with SQLite persistence", "mobile"],
    ["Enterprise JVM developer using Hibernate", "java"],
    ["Read serial data from embedded devices", "controls"],
    ["Optimise Linux game graphics with OpenGL", "systems"],
    ["Backend developer for ASP.NET Core", "dotnet"],
    ["Business intelligence reports in Power BI", "analytics"],
    ["Predictive analytics using Python and pandas", "ml"],
    ["Manage container clusters on AWS", "cloud"],
    ["Estimate building materials from CAD drawings", "civil"],
    ["CAD modelling with SolidWorks and CNC machining", "mechanical"],
    ["Design a circuit using hardware description languages", "electronics"],
    ["Build a financial plan in Excel", "finance"],
    ["Research buying behaviour for a new product", "marketing"],
    ["Run induction sessions for newly recruited staff", "people"],
    ["Wildlife conservation", null], ["Dental surgery", null],
    ["Bharatanatyam choreography", null], ["French interpretation", null],
];
export const queries = [
    ...Object.entries({exact, natural, evidence}).flatMap(([group, rows]) =>
        rows.map(([text, expected]) => ({group, text, expected}))),
    ...unrelated.map(text => ({group:"unrelated",text,expected:null})),
    ...challenge.map(([text,expected]) => ({group:"challenge",text,expected})),
].map((row,index)=>({id:index+1,...row}));
