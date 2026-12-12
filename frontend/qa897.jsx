import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import './src/styles/index.css';
import {EmployeeInvitationsPage} from './src/pages/sitter/EmployeeInvitationsPage.jsx';
import {createEmployeeSchedulingApi} from './src/services/employee-scheduling-api.js';
const api=createEmployeeSchedulingApi(async (path,opts)=>{
 if(path.endsWith('/work-areas'))return {data:{options:[{code:'DISTRICT_DONG_DA',label:'Đống Đa'},{code:'DISTRICT_HAI_BA_TRUNG',label:'Hai Bà Trưng'}]}};
 if(path.includes('/offers'))return {data:{items:[]}};
 const res=await fetch('/api/v1'+path,opts);if(!res.ok)throw Error(await res.text());return res.json();
});
createRoot(document.getElementById('root')).render(<MemoryRouter><EmployeeInvitationsPage api={api}/></MemoryRouter>);
