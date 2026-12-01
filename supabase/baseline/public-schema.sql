--
-- PostgreSQL database dump
--


-- Dumped from database version 17.6
-- Dumped by pg_dump version 18.0

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: pg_database_owner
--

CREATE SCHEMA public;


ALTER SCHEMA public OWNER TO pg_database_owner;

--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: pg_database_owner
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: application_status; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.application_status AS ENUM (
    'applied',
    'absent',
    'aptitude_cleared',
    'technical_cleared',
    'hr_cleared',
    'rejected',
    'offered',
    'accepted',
    'shortlisted',
    'interviewing'
);


ALTER TYPE public.application_status OWNER TO postgres;

--
-- Name: job_tier; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.job_tier AS ENUM (
    'dream',
    'non_dream',
    'mass_recruitment',
    'Mass',
    'Core',
    'Dream',
    'Super Dream'
);


ALTER TYPE public.job_tier OWNER TO postgres;

--
-- Name: user_role; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.user_role AS ENUM (
    'student',
    'hr',
    'tpo'
);


ALTER TYPE public.user_role OWNER TO postgres;

--
-- Name: calculate_application_match(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.calculate_application_match(app_id uuid) RETURNS numeric
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  student_vec VECTOR(3072);
  job_vec VECTOR(3072);
  similarity NUMERIC;
BEGIN
  -- Retrieve the student's skill embedding
  SELECT s.skills_embedding INTO student_vec
  FROM public.applications a
  JOIN public.students s ON a.student_id = s.id
  WHERE a.id = app_id;

  -- Retrieve the job's requirement embedding
  SELECT j.requirement_embedding INTO job_vec
  FROM public.applications a
  JOIN public.jobs j ON a.job_id = j.id
  WHERE a.id = app_id;

  -- Calculate cosine similarity (returns 1 for exact match, 0 for orthogonal)
  IF student_vec IS NOT NULL AND job_vec IS NOT NULL THEN
    similarity := (1 - (student_vec <=> job_vec)) * 100;

    -- Round to 2 decimal places and update the applications table
    UPDATE public.applications
    SET match_score = ROUND(similarity::numeric, 2)
    WHERE id = app_id;

    RETURN ROUND(similarity::numeric, 2);
  ELSE
    -- Return 0 if either embedding is missing
    UPDATE public.applications SET match_score = 0 WHERE id = app_id;
    RETURN 0;
  END IF;
END;
$$;


ALTER FUNCTION public.calculate_application_match(app_id uuid) OWNER TO postgres;

--
-- Name: handle_new_user(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
  INSERT INTO public.users (id, email, role, is_active)
  VALUES (
    new.id,
    new.email,
    -- We will pass the requested role from the frontend inside the user metadata
    (new.raw_user_meta_data->>'role')::public.user_role,
    true
  );
  RETURN new;
END;
$$;


ALTER FUNCTION public.handle_new_user() OWNER TO postgres;

--
-- Name: rls_auto_enable(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


ALTER FUNCTION public.rls_auto_enable() OWNER TO postgres;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: applications; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.applications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid NOT NULL,
    student_id uuid NOT NULL,
    match_score numeric(5,2),
    status public.application_status DEFAULT 'applied'::public.application_status NOT NULL,
    tpo_notes text,
    applied_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);


ALTER TABLE public.applications OWNER TO postgres;

--
-- Name: jobs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    recruiter_id uuid NOT NULL,
    title text NOT NULL,
    description text NOT NULL,
    location text DEFAULT 'On-Site'::text,
    ctc_lpa numeric(5,2) NOT NULL,
    tier public.job_tier DEFAULT 'non_dream'::public.job_tier NOT NULL,
    min_cgpa numeric(3,2) DEFAULT 0.00 NOT NULL,
    max_backlogs_allowed integer DEFAULT 0 NOT NULL,
    allowed_departments text[] NOT NULL,
    requirement_embedding public.vector(3072),
    deadline timestamp with time zone NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);


ALTER TABLE public.jobs OWNER TO postgres;

--
-- Name: placement_offers; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.placement_offers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    student_id uuid NOT NULL,
    job_id uuid NOT NULL,
    offered_ctc numeric(5,2) NOT NULL,
    tier public.job_tier NOT NULL,
    offer_letter_url text,
    accepted_by_student boolean DEFAULT true,
    issued_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);


ALTER TABLE public.placement_offers OWNER TO postgres;

--
-- Name: post_drive_feedback; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.post_drive_feedback (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid NOT NULL,
    reviewer_id uuid NOT NULL,
    difficulty_level integer,
    experience_rating integer,
    feedback_text text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT post_drive_feedback_difficulty_level_check CHECK (((difficulty_level >= 1) AND (difficulty_level <= 5))),
    CONSTRAINT post_drive_feedback_experience_rating_check CHECK (((experience_rating >= 1) AND (experience_rating <= 5)))
);


ALTER TABLE public.post_drive_feedback OWNER TO postgres;

--
-- Name: recruiters; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.recruiters (
    id uuid NOT NULL,
    full_name text NOT NULL,
    company_name text NOT NULL,
    company_website text,
    designation text NOT NULL,
    is_verified_by_tpo boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);


ALTER TABLE public.recruiters OWNER TO postgres;

--
-- Name: students; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.students (
    id uuid NOT NULL,
    full_name text NOT NULL,
    usn text NOT NULL,
    department text NOT NULL,
    phone_number text,
    cgpa numeric(3,2) DEFAULT 0.00 NOT NULL,
    active_backlogs integer DEFAULT 0 NOT NULL,
    resume_url text,
    tenth_marks_url text,
    twelfth_marks_url text,
    degree_marks_url text,
    extracted_skills_text text,
    skills_embedding public.vector(3072),
    is_placed boolean DEFAULT false NOT NULL,
    current_offer_tier public.job_tier,
    is_blacklisted boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    branch text,
    current_semester integer,
    tenth_percentage numeric,
    twelfth_percentage numeric,
    degree_percentage numeric,
    CONSTRAINT students_active_backlogs_check CHECK ((active_backlogs >= 0)),
    CONSTRAINT students_cgpa_check CHECK (((cgpa >= 0.00) AND (cgpa <= 10.00)))
);


ALTER TABLE public.students OWNER TO postgres;

--
-- Name: users; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.users (
    id uuid NOT NULL,
    email text NOT NULL,
    role public.user_role NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);


ALTER TABLE public.users OWNER TO postgres;

--
-- Name: applications applications_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_pkey PRIMARY KEY (id);


--
-- Name: jobs jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_pkey PRIMARY KEY (id);


--
-- Name: placement_offers placement_offers_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.placement_offers
    ADD CONSTRAINT placement_offers_pkey PRIMARY KEY (id);


--
-- Name: post_drive_feedback post_drive_feedback_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.post_drive_feedback
    ADD CONSTRAINT post_drive_feedback_pkey PRIMARY KEY (id);


--
-- Name: recruiters recruiters_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.recruiters
    ADD CONSTRAINT recruiters_pkey PRIMARY KEY (id);


--
-- Name: students students_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.students
    ADD CONSTRAINT students_pkey PRIMARY KEY (id);


--
-- Name: students students_usn_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.students
    ADD CONSTRAINT students_usn_key UNIQUE (usn);


--
-- Name: applications unique_student_job_application; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT unique_student_job_application UNIQUE (job_id, student_id);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: applications applications_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: applications applications_student_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_student_id_fkey FOREIGN KEY (student_id) REFERENCES public.students(id) ON DELETE CASCADE;


--
-- Name: jobs jobs_recruiter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_recruiter_id_fkey FOREIGN KEY (recruiter_id) REFERENCES public.recruiters(id) ON DELETE CASCADE;


--
-- Name: placement_offers placement_offers_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.placement_offers
    ADD CONSTRAINT placement_offers_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: placement_offers placement_offers_student_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.placement_offers
    ADD CONSTRAINT placement_offers_student_id_fkey FOREIGN KEY (student_id) REFERENCES public.students(id) ON DELETE CASCADE;


--
-- Name: post_drive_feedback post_drive_feedback_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.post_drive_feedback
    ADD CONSTRAINT post_drive_feedback_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: post_drive_feedback post_drive_feedback_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.post_drive_feedback
    ADD CONSTRAINT post_drive_feedback_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: recruiters recruiters_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.recruiters
    ADD CONSTRAINT recruiters_id_fkey FOREIGN KEY (id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: students students_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.students
    ADD CONSTRAINT students_id_fkey FOREIGN KEY (id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: users users_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: jobs Anyone can view jobs; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "Anyone can view jobs" ON public.jobs FOR SELECT USING (true);


--
-- Name: placement_offers HR can manage offers for their jobs; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "HR can manage offers for their jobs" ON public.placement_offers USING ((EXISTS ( SELECT 1
   FROM public.jobs
  WHERE ((jobs.id = placement_offers.job_id) AND (jobs.recruiter_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.jobs
  WHERE ((jobs.id = placement_offers.job_id) AND (jobs.recruiter_id = auth.uid())))));


--
-- Name: jobs HR can manage own jobs; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "HR can manage own jobs" ON public.jobs USING ((auth.uid() = recruiter_id)) WITH CHECK ((auth.uid() = recruiter_id));


--
-- Name: recruiters HR can manage own profile; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "HR can manage own profile" ON public.recruiters USING ((auth.uid() = id)) WITH CHECK ((auth.uid() = id));


--
-- Name: applications HR can update applications; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "HR can update applications" ON public.applications FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.jobs
  WHERE ((jobs.id = applications.job_id) AND (jobs.recruiter_id = auth.uid())))));


--
-- Name: students HR can view applicant profiles; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "HR can view applicant profiles" ON public.students FOR SELECT USING ((EXISTS ( SELECT 1
   FROM (public.applications a
     JOIN public.jobs j ON ((a.job_id = j.id)))
  WHERE ((a.student_id = students.id) AND (j.recruiter_id = auth.uid())))));


--
-- Name: applications HR can view applicants for their jobs; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "HR can view applicants for their jobs" ON public.applications FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.jobs
  WHERE ((jobs.id = applications.job_id) AND (jobs.recruiter_id = auth.uid())))));


--
-- Name: applications Students can insert own applications; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "Students can insert own applications" ON public.applications FOR INSERT WITH CHECK ((auth.uid() = student_id));


--
-- Name: students Students can insert their own profile; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "Students can insert their own profile" ON public.students FOR INSERT WITH CHECK ((auth.uid() = id));


--
-- Name: placement_offers Students can manage own offers; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "Students can manage own offers" ON public.placement_offers USING ((auth.uid() = student_id)) WITH CHECK ((auth.uid() = student_id));


--
-- Name: students Students can manage own profile; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "Students can manage own profile" ON public.students USING ((auth.uid() = id)) WITH CHECK ((auth.uid() = id));


--
-- Name: students Students can update their own profile; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "Students can update their own profile" ON public.students FOR UPDATE USING ((auth.uid() = id)) WITH CHECK ((auth.uid() = id));


--
-- Name: applications Students can view own applications; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "Students can view own applications" ON public.applications FOR SELECT USING ((auth.uid() = student_id));


--
-- Name: students Students can view their own profile; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "Students can view their own profile" ON public.students FOR SELECT USING ((auth.uid() = id));


--
-- Name: students TPOs can update all students; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "TPOs can update all students" ON public.students FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.users
  WHERE ((users.id = auth.uid()) AND (users.role = 'tpo'::public.user_role)))));


--
-- Name: recruiters TPOs can update recruiters; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "TPOs can update recruiters" ON public.recruiters FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.users
  WHERE ((users.id = auth.uid()) AND (users.role = 'tpo'::public.user_role)))));


--
-- Name: jobs TPOs can view all jobs; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "TPOs can view all jobs" ON public.jobs FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.users
  WHERE ((users.id = auth.uid()) AND (users.role = 'tpo'::public.user_role)))));


--
-- Name: placement_offers TPOs can view all offers; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "TPOs can view all offers" ON public.placement_offers FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.users
  WHERE ((users.id = auth.uid()) AND (users.role = 'tpo'::public.user_role)))));


--
-- Name: recruiters TPOs can view all recruiters; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "TPOs can view all recruiters" ON public.recruiters FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.users
  WHERE ((users.id = auth.uid()) AND (users.role = 'tpo'::public.user_role)))));


--
-- Name: students TPOs can view all students; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "TPOs can view all students" ON public.students FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.users
  WHERE ((users.id = auth.uid()) AND (users.role = 'tpo'::public.user_role)))));


--
-- Name: users Users can view their own role; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "Users can view their own role" ON public.users FOR SELECT USING ((auth.uid() = id));


--
-- Name: applications; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.applications ENABLE ROW LEVEL SECURITY;

--
-- Name: jobs; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: placement_offers; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.placement_offers ENABLE ROW LEVEL SECURITY;

--
-- Name: post_drive_feedback; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.post_drive_feedback ENABLE ROW LEVEL SECURITY;

--
-- Name: recruiters; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.recruiters ENABLE ROW LEVEL SECURITY;

--
-- Name: students; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;

--
-- Name: users; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: pg_database_owner
--

GRANT USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;


--
-- Name: FUNCTION calculate_application_match(app_id uuid); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.calculate_application_match(app_id uuid) TO anon;
GRANT ALL ON FUNCTION public.calculate_application_match(app_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.calculate_application_match(app_id uuid) TO service_role;


--
-- Name: FUNCTION handle_new_user(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.handle_new_user() TO anon;
GRANT ALL ON FUNCTION public.handle_new_user() TO authenticated;
GRANT ALL ON FUNCTION public.handle_new_user() TO service_role;


--
-- Name: FUNCTION rls_auto_enable(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.rls_auto_enable() TO anon;
GRANT ALL ON FUNCTION public.rls_auto_enable() TO authenticated;
GRANT ALL ON FUNCTION public.rls_auto_enable() TO service_role;


--
-- Name: TABLE applications; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.applications TO anon;
GRANT ALL ON TABLE public.applications TO authenticated;
GRANT ALL ON TABLE public.applications TO service_role;


--
-- Name: TABLE jobs; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.jobs TO anon;
GRANT ALL ON TABLE public.jobs TO authenticated;
GRANT ALL ON TABLE public.jobs TO service_role;


--
-- Name: TABLE placement_offers; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.placement_offers TO anon;
GRANT ALL ON TABLE public.placement_offers TO authenticated;
GRANT ALL ON TABLE public.placement_offers TO service_role;


--
-- Name: TABLE post_drive_feedback; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.post_drive_feedback TO anon;
GRANT ALL ON TABLE public.post_drive_feedback TO authenticated;
GRANT ALL ON TABLE public.post_drive_feedback TO service_role;


--
-- Name: TABLE recruiters; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.recruiters TO anon;
GRANT ALL ON TABLE public.recruiters TO authenticated;
GRANT ALL ON TABLE public.recruiters TO service_role;


--
-- Name: TABLE students; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.students TO anon;
GRANT ALL ON TABLE public.students TO authenticated;
GRANT ALL ON TABLE public.students TO service_role;


--
-- Name: TABLE users; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.users TO anon;
GRANT ALL ON TABLE public.users TO authenticated;
GRANT ALL ON TABLE public.users TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: supabase_admin
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: supabase_admin
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: supabase_admin
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO service_role;


--
-- PostgreSQL database dump complete
--
