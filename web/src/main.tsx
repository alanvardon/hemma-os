import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/tokens.css'
import './styles/global.css'
import './styles/auth.css'
import './styles/home.css'
import './styles/flip-clock.css'
import './styles/selects.css'
import './styles/components.css'
import './styles/konsultkalkyl.css'
import './styles/lonevaxling.css'
import './styles/student-loan.css'
import './styles/tool-views.css'
import './styles/bolanekoll.css'
import './styles/manadsavslut.css'
import './styles/budget-views.css'
import './styles/salary-views.css'
import './styles/huskalendern.css'
import './styles/husplanen.css'
import './styles/modals.css'
import './styles/purchase-views.css'
import './styles/charts.css'
import './styles/transitions.css'
import './styles/salary-submit.css'
import './styles/touch-inputs.css'
import './styles/error.css'
import './styles/motion.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
