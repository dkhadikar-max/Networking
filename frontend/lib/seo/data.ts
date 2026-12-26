export const APP_URL = 'https://buildyournetwork.online';
export const APP_NAME = 'Build Your Network';
export const APP_DESCRIPTION = 'The professional networking app built for founders, builders, and ambitious professionals.';
export const OG_IMAGE = `${APP_URL}/assets/logo.png`;

export interface CityData {
  name: string;
  state: string;
  ecosystem: string;
  hubs: string;
  excerpt: string;
}

export const CITIES: Record<string, CityData> = {
  hyderabad:         { name: 'Hyderabad',         state: 'Telangana',       ecosystem: 'biotech, pharma, IT services, and deep tech',                       hubs: 'T-Hub, NASSCOM Hyderabad, and IIT Hyderabad',                             excerpt: "Hyderabad is home to T-Hub, one of Asia's largest startup incubators, and a rapidly growing ecosystem of tech, biotech, and deep-tech startups." },
  bengaluru:         { name: 'Bengaluru',          state: 'Karnataka',       ecosystem: 'SaaS, AI/ML, fintech, consumer internet, and deep tech',             hubs: 'NASSCOM CoE, IISc, IIMB NSRCEL, and a dense VC ecosystem',               excerpt: "Bengaluru is India's Silicon Valley with the highest density of tech startups, angel investors, and VC firms in the country." },
  mumbai:            { name: 'Mumbai',             state: 'Maharashtra',     ecosystem: 'fintech, D2C, media, edtech, and healthcare',                       hubs: 'IIT Bombay STP, WeWork Labs, and a large angel investor network',         excerpt: "Mumbai is India's financial capital and home to a thriving fintech and D2C startup ecosystem." },
  delhi:             { name: 'Delhi / NCR',        state: 'Delhi',           ecosystem: 'edtech, logistics, enterprise SaaS, and e-commerce',               hubs: 'IIT Delhi, NASSCOM 10000 Startups, and Delhi Startup Hub',               excerpt: "Delhi NCR is India's second-largest startup hub, anchored by Gurugram and Noida." },
  pune:              { name: 'Pune',               state: 'Maharashtra',     ecosystem: 'manufacturing tech, SaaS, automotive, and edtech',                 hubs: 'Venture Center, College of Engineering Pune, and Persistent Systems',     excerpt: "Pune combines a large student population from top engineering colleges with proximity to Mumbai's capital markets." },
  chennai:           { name: 'Chennai',            state: 'Tamil Nadu',      ecosystem: 'hardware, deep tech, automotive, and health tech',                  hubs: 'IIT Madras Research Park, NASSCOM Chennai, and SIPCOT IT Park',          excerpt: "Chennai has one of India's strongest deep-tech and hardware startup ecosystems, anchored by IIT Madras Research Park." },
  kolkata:           { name: 'Kolkata',            state: 'West Bengal',     ecosystem: 'fintech, agritech, social impact, and e-commerce',                 hubs: 'IIT Kharagpur, Bengal Startup, and Calcutta Innovation Hub',             excerpt: "Kolkata is an emerging startup hub with strength in fintech, agritech, and social impact ventures." },
  ahmedabad:         { name: 'Ahmedabad',          state: 'Gujarat',         ecosystem: 'fintech, MSME tech, manufacturing, and agritech',                  hubs: 'GUSEC, IIM Ahmedabad CIIE, and GIFT City',                              excerpt: "Ahmedabad is the entrepreneurial capital of Gujarat — a state with the highest density of small-business owners in India." },
  jaipur:            { name: 'Jaipur',             state: 'Rajasthan',       ecosystem: 'travel tech, fashion tech, handicraft e-commerce, and edtech',      hubs: 'iStart Rajasthan, IIT Jodhpur, and Jaipur Startup Ecosystem',            excerpt: "Jaipur is India's fastest-growing Tier 2 startup hub with strength in travel tech, fashion tech, and e-commerce." },
  kochi:             { name: 'Kochi',              state: 'Kerala',          ecosystem: 'tourism tech, sustainability, fintech, and health tech',            hubs: 'Kerala Startup Mission (KSUM), Startup Village, and Infopark',           excerpt: "Kochi leads Kerala's startup ecosystem driven by Kerala Startup Mission, one of India's most active state-run startup programs." },
  gurgaon:           { name: 'Gurgaon',            state: 'Haryana',         ecosystem: 'fintech, edtech, enterprise SaaS, HR tech, and mobility',           hubs: 'Awfis, WeWork Gurgaon, and the Cyber City startup corridor',             excerpt: "Gurgaon (Gurugram) is the corporate and startup spine of Delhi NCR." },
  noida:             { name: 'Noida',              state: 'Uttar Pradesh',   ecosystem: 'IT services, gaming, edtech, e-commerce, and media tech',           hubs: 'STPI Noida, Amity University, and the Sector 62 tech corridor',          excerpt: "Noida is the technology backbone of Delhi NCR, anchored by a dense IT services cluster." },
  chandigarh:        { name: 'Chandigarh',         state: 'Punjab',          ecosystem: 'IT services, health tech, agritech, and clean energy',              hubs: 'PEC University Startup Hub, IT Park Chandigarh, and STPI Chandigarh',    excerpt: "Chandigarh anchors the Punjab-Haryana startup corridor with a strong IT services base." },
  coimbatore:        { name: 'Coimbatore',         state: 'Tamil Nadu',      ecosystem: 'manufacturing tech, textiles, engineering, and IoT',                hubs: 'PSG-STEP, CODISSIA, and Amrita School of Business',                      excerpt: "Coimbatore is Tamil Nadu's industrial powerhouse — home to thousands of engineering MSMEs." },
  surat:             { name: 'Surat',              state: 'Gujarat',         ecosystem: 'diamond tech, textile fintech, MSME digitisation, and logistics',   hubs: 'SVNIT Surat Incubation and Surat Diamond Bourse',                        excerpt: "Surat is India's diamond and textile trading capital, generating $30B+ in annual trade." },
  visakhapatnam:     { name: 'Visakhapatnam',      state: 'Andhra Pradesh',  ecosystem: 'pharma, IT services, blue economy, and logistics',                  hubs: 'Andhra University Tech Park and Vizag Fintech Valley',                   excerpt: "Visakhapatnam (Vizag) is Andhra Pradesh's technology gateway, anchored by Fintech Valley." },
  indore:            { name: 'Indore',             state: 'Madhya Pradesh',  ecosystem: 'manufacturing tech, fintech, MSME digitisation, and agritech',      hubs: 'IIT Indore, Indore Smart City Lab, and NASSCOM Indore Chapter',          excerpt: "Indore is emerging as central India's startup capital." },
  nagpur:            { name: 'Nagpur',             state: 'Maharashtra',     ecosystem: 'agritech, logistics, clean energy, and orange economy',             hubs: 'VNIT Nagpur Incubation Centre and MIHAN Special Economic Zone',          excerpt: "Nagpur sits at India's geographic center and is a critical logistics node." },
  lucknow:           { name: 'Lucknow',            state: 'Uttar Pradesh',   ecosystem: 'edtech, agritech, fintech, and government-tech',                   hubs: 'IIM Lucknow and Lucknow Startup Hub',                                    excerpt: "Lucknow is Uttar Pradesh's rising startup hub." },
  bhopal:            { name: 'Bhopal',             state: 'Madhya Pradesh',  ecosystem: 'agritech, manufacturing tech, smart city solutions, and edtech',   hubs: 'MANIT Bhopal Tech Hub and MP Startup Policy Centre',                     excerpt: "Bhopal is Madhya Pradesh's startup gateway." },
  thiruvananthapuram: { name: 'Thiruvananthapuram', state: 'Kerala',         ecosystem: 'space tech, IT services, health tech, and clean energy',            hubs: 'Kerala Startup Mission, Technopark, and IIST',                           excerpt: "Thiruvananthapuram is home to ISRO and Technopark." },
  mysuru:            { name: 'Mysuru',             state: 'Karnataka',       ecosystem: 'IT services, tourism tech, heritage tech, and health tech',         hubs: 'KITS Mysuru and University of Mysore Incubation',                        excerpt: "Mysuru combines a large IT services workforce with a growing startup ecosystem." },
  kota:              { name: 'Kota',               state: 'Rajasthan',       ecosystem: 'edtech, coaching tech, fintech for students, and e-learning',       hubs: 'Allen Career Institute and iStart Kota',                                 excerpt: "Kota is India's coaching capital — educating over 200,000 students annually." },
};

export interface IndustryData {
  name: string;
  description: string;
  tags: string[];
  faqs: { q: string; a: string }[];
}

export const INDUSTRIES: Record<string, IndustryData> = {
  saas: {
    name: 'SaaS',
    description: 'Software-as-a-Service founders, product managers, and engineers',
    tags: ['Product', 'Engineering', 'Growth', 'Sales', 'Customer Success'],
    faqs: [
      { q: 'How do I find SaaS co-founders on BYN?', a: 'Choose "Find Co-founder" as a goal, add SaaS and your tech stack to your profile, and say what you are building. BYN shows you people whose goals and work fit, near you or worldwide.' },
      { q: 'Can I find SaaS investors on Build Your Network?', a: 'You can look for them. Choose "Investment Opportunities" as a goal and say what you are raising for, so investors who see your profile know why to connect.' },
    ],
  },
  fintech: {
    name: 'Fintech',
    description: 'Fintech founders, engineers, compliance experts, and investors',
    tags: ['Payments', 'Lending', 'WealthTech', 'InsurTech', 'Compliance'],
    faqs: [
      { q: 'Where can fintech founders network in India?', a: 'On Build Your Network, fintech founders can look for engineers, compliance advisors and investors. Add Fintech to your interests so people who share it can see that.' },
      { q: 'How do I find a fintech co-founder?', a: 'Choose "Find Co-founder" as a goal, add your skills, such as payments, lending or regulation, and say who you need. BYN shows you people whose goals and work fit.' },
    ],
  },
  'ai-ml': {
    name: 'AI / ML',
    description: 'AI researchers, ML engineers, and applied AI product builders',
    tags: ['Machine Learning', 'Deep Learning', 'NLP', 'Computer Vision', 'MLOps'],
    faqs: [
      { q: 'How do I network with AI engineers in India?', a: 'Add AI / ML to your interests, choose your goals and say what you are working on. BYN shows you when you share skills or interests with someone.' },
      { q: 'Where can AI founders find technical co-founders?', a: 'On Build Your Network. Choose "Find Co-founder" as a goal, describe what you are building and the skills you need, and search near you, among remote workers or worldwide.' },
    ],
  },
  ecommerce: {
    name: 'E-commerce',
    description: 'D2C founders, marketplace builders, and e-commerce operators',
    tags: ['D2C', 'Marketplace', 'Logistics', 'Supply Chain', 'Growth'],
    faqs: [
      { q: 'How do I find e-commerce collaborators on BYN?', a: 'Add E-commerce to your interests, choose your goals and say what you are working on. You will see people whose goals, skills or interests fit yours.' },
      { q: 'Can I find investors for my D2C brand on Build Your Network?', a: 'You can look for them. Choose "Investment Opportunities" as a goal, describe your brand, and say what you are raising for.' },
    ],
  },
  healthtech: {
    name: 'HealthTech',
    description: 'Health tech founders, doctors-turned-entrepreneurs, and med-tech builders',
    tags: ['Digital Health', 'MedTech', 'Telemedicine', 'Health Data', 'Pharma'],
    faqs: [
      { q: 'How do I network with healthtech founders in India?', a: 'Add HealthTech to your interests and say what you are working on. BYN tells you when you share skills or interests with someone, or when their work fits what you are looking for.' },
    ],
  },
  edtech: {
    name: 'EdTech',
    description: 'EdTech founders, educators, and learning product builders',
    tags: ['Online Learning', 'Skill Development', 'K-12', 'Higher Education', 'Assessment'],
    faqs: [
      { q: 'Where can EdTech founders network in India?', a: 'On Build Your Network. Add EdTech to your interests, choose your goals, and look for founders, educators and investors near you or across the country.' },
    ],
  },
  agritech: {
    name: 'AgriTech',
    description: 'AgriTech founders, agronomists, and rural tech builders',
    tags: ['Precision Farming', 'Agri-Fintech', 'Cold Chain', 'Farm-to-Market', 'Crop Tech'],
    faqs: [
      { q: 'How do I find AgriTech co-founders in India?', a: 'Choose "Find Co-founder" as a goal, add AgriTech to your interests and say who you need. You can join from any city, including Tier 2 cities.' },
    ],
  },
  'web3': {
    name: 'Web3 / Crypto',
    description: 'Web3 founders, blockchain developers, and DeFi builders',
    tags: ['Blockchain', 'DeFi', 'NFT', 'Smart Contracts', 'DAO'],
    faqs: [
      { q: 'Where can Web3 builders network in India?', a: 'On Build Your Network. Add Web3 / Crypto to your interests, choose your goals, and look for developers, founders and investors near you or worldwide.' },
    ],
  },
};

export interface RoleData {
  name: string;
  description: string;
  lookingFor: string[];
  faqs: { q: string; a: string }[];
}

export const ROLES: Record<string, RoleData> = {
  'product-manager': {
    name: 'Product Manager',
    description: 'Product managers, CPOs, and product-led founders',
    lookingFor: ['Engineers', 'Designers', 'Co-founders', 'Mentors', 'Investors'],
    faqs: [
      { q: 'How can product managers network in India?', a: 'Add "Product Management" as a skill, choose your goals and say what you are working on. BYN uses these to decide who you see first.' },
      { q: 'Where do PMs find co-founders to build startups?', a: 'On Build Your Network. Choose "Find Co-founder" as a goal, add your skills, and describe the engineer or designer you need.' },
    ],
  },
  founder: {
    name: 'Founder',
    description: 'Startup founders at every stage, from idea to Series B+',
    lookingFor: ['Co-founders', 'Engineers', 'Investors', 'Advisors', 'Early customers'],
    faqs: [
      { q: 'What is the best networking app for startup founders in India?', a: 'It depends on what you need. Build Your Network is made for meeting co-founders, investors and advisors: members choose their goals and say what they are building, so you know why a conversation makes sense.' },
      { q: 'How do I find a co-founder in India?', a: 'Create a free BYN profile, choose "Find Co-founder" as a goal, and add your skills and what you are building. Look at people within 200 km first, or search worldwide.' },
    ],
  },
  engineer: {
    name: 'Software Engineer',
    description: 'Developers and engineers looking to build, collaborate, or co-found',
    lookingFor: ['Co-founders', 'PMs', 'Designers', 'Interesting projects', 'Startup roles'],
    faqs: [
      { q: 'How can software engineers find startup co-founders?', a: 'Add your tech stack as skills and choose "Find Co-founder" or "Find Opportunities" as a goal. Say what kind of product you want to build, so founders can see it.' },
    ],
  },
  designer: {
    name: 'Designer',
    description: 'UX/UI designers, design leads, and design-focused founders',
    lookingFor: ['Engineers', 'Co-founders', 'Freelance clients', 'Design-led startups'],
    faqs: [
      { q: 'How do designers network with startup founders on BYN?', a: 'Add Design as a skill and choose "Find Clients" or "Find Co-founder" as a goal. Say what kind of team you want to design for, so founders can see it.' },
    ],
  },
  'growth-marketer': {
    name: 'Growth Marketer',
    description: 'Growth hackers, performance marketers, and CMOs',
    lookingFor: ['Startups to join', 'Co-founders', 'Consulting clients', 'Marketing tools'],
    faqs: [
      { q: 'How do growth marketers find startups to work with on BYN?', a: 'Add skills such as Growth, Marketing and SEO, and choose "Find Clients" or "Find Opportunities" as a goal. Say what kind of startup you want to work with.' },
    ],
  },
  investor: {
    name: 'Investor',
    description: 'Angel investors, VCs, and family offices looking for deals',
    lookingFor: ['Founders', 'Deal flow', 'Co-investors', 'Sector experts'],
    faqs: [
      { q: 'How do investors find startups on Build Your Network?', a: 'Choose "Investment Opportunities" as a goal, add your sectors as interests, and read what each founder is building and looking for.' },
      { q: 'Can investors use BYN to source deals?', a: 'Yes, as one of several sources. Founders who are raising can say so in their profile. BYN is still young, so expect to browse people rather than a long list of deals.' },
    ],
  },
  mentor: {
    name: 'Mentor',
    description: 'Experienced operators and founders offering mentorship',
    lookingFor: ['Early-stage founders to guide', 'Advisory board roles', 'Community'],
    faqs: [
      { q: 'How do mentors connect with founders on BYN?', a: 'Choose "Mentorship" as a goal and say what you can help with. Use the Mentorship filter in Discover to see others with that goal, and connect with those you can help.' },
    ],
  },
  freelancer: {
    name: 'Freelancer',
    description: 'Freelance developers, designers, writers, and consultants',
    lookingFor: ['Startup clients', 'Long-term projects', 'Referral networks'],
    faqs: [
      { q: 'How do freelancers find startup clients on BYN?', a: 'Choose "Find Clients" as a goal and add your skills. Say what kind of client you want, then agree the work directly with them. BYN takes no commission.' },
    ],
  },
};
