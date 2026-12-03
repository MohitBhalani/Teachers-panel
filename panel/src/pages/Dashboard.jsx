import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Users, Layers, BookOpen, FileText, HelpCircle, Library, Plus, ArrowRight, CheckCircle2, Clock, AlertTriangle } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../store/AuthContext';
import { Loading, ErrorBox, errMsg } from '../components/common';

const TYPE_LABEL = { MCQ: 'MCQ', FILL_BLANK: 'Fill in the blanks', TRUE_FALSE: 'True / False', MATCH: 'Match the following' };

export default function Dashboard() {
  const { user, can } = useAuth();
  const isAdmin = user.role === 'SUPER_ADMIN';
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/panel/dashboard').then((r) => setData(r.data.data)).catch((e) => setError(errMsg(e)));
  }, []);

  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  const stats = data && [
    ...(isAdmin ? [{ label: 'Teachers', value: data.teachers, icon: Users, c: 'c1' }] : []),
    { label: 'Questions', value: data.questions, icon: HelpCircle, c: 'c2' },
    { label: 'My questions', value: data.myQuestions, icon: FileText, c: 'c3' },
    { label: 'Standards', value: data.standards, icon: Layers, c: 'c4' },
    { label: 'Subjects', value: data.subjects, icon: BookOpen, c: 'c5' },
    { label: 'Chapters', value: data.chapters, icon: Library, c: 'c6' },
  ];

  const totalQ = data ? Math.max(1, data.questions) : 1;

  return (
    <div>
      <div className="hero">
        <h1>{greet}, {user.name.split(' ')[0]} 👋</h1>
        <p>Build the question bank chapter by chapter. Everything you add here is served to the student app.</p>
        {can('questions.create') && <Link to="/questions" className="btn"><Plus size={16} />Add question</Link>}
      </div>

      <ErrorBox>{error}</ErrorBox>
      {!data && !error && <Loading />}

      {data && data.refundPending > 0 && (
        <Link to="/orders?status=PAID_UNFULFILLED" className="alert error refund-banner">
          <AlertTriangle size={18} />
          <span><b>{data.refundPending} order{data.refundPending > 1 ? 's' : ''}</b> need a refund (payment received but the subscription was not activated). Review and refund them.</span>
          <ArrowRight size={16} style={{ marginLeft: 'auto' }} />
        </Link>
      )}

      {data && (
        <>
          <div className="stats">
            {stats.map((s) => (
              <div className="card stat" key={s.label}>
                <div className={`ico ${s.c}`}><s.icon size={22} /></div>
                <div><b>{s.value}</b><span>{s.label}</span></div>
              </div>
            ))}
          </div>

          <div className="two-col">
            <div className="card card-pad">
              <h3 className="card-title">Questions by type</h3>
              {Object.keys(TYPE_LABEL).map((t) => (
                <div className="bar-row" key={t}>
                  <span className="name">{TYPE_LABEL[t]}</span>
                  <div className="bar"><i style={{ width: `${((data.byType[t] || 0) / totalQ) * 100}%` }} /></div>
                  <span className="n">{data.byType[t] || 0}</span>
                </div>
              ))}
              <h3 className="card-title" style={{ marginTop: 22 }}>Quick actions</h3>
              <div className="quick">
                <Link to="/questions"><HelpCircle size={18} />Manage questions<ArrowRight size={15} style={{ marginLeft: 'auto' }} /></Link>
                {can('selection.view') && <Link to="/selection"><Layers size={18} />Selection<ArrowRight size={15} style={{ marginLeft: 'auto' }} /></Link>}
                {isAdmin && <Link to="/teachers"><Users size={18} />Manage teachers<ArrowRight size={15} style={{ marginLeft: 'auto' }} /></Link>}
                {isAdmin && <Link to="/roles"><Layers size={18} />Roles &amp; permissions<ArrowRight size={15} style={{ marginLeft: 'auto' }} /></Link>}
              </div>
            </div>

            <div className="card card-pad">
              <h3 className="card-title">Project modules</h3>
              <ul className="road">
                {[
                  ['Teacher login & management', true],
                  ['Selection (Board / Standard / Subject / Chapter)', true],
                  ['Question bank (manual)', true],
                  ['Excel import', true],
                  ['Student app APIs', true],
                  ['Subscription plans & payment APIs', true],
                  ['Orders & transactions view', true],
                ].map(([name, done]) => (
                  <li key={name}>
                    {done ? <CheckCircle2 size={18} color="#16a34a" /> : <Clock size={18} color="#94a3b8" />}
                    <span>{name}</span>
                    <span className={`badge ${done ? 'green' : 'gray'}`} style={{ flex: 'none' }}>{done ? 'Done' : 'Upcoming'}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
